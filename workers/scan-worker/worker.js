// scan-worker: reads jobs from scan-jobs, runs the scan, saves findings to S3,
// marks the scan COMPLETED and queues a triage job for the triage-worker.

import { SQSClient, ReceiveMessageCommand, DeleteMessageCommand, ChangeMessageVisibilityCommand, SendMessageCommand } from "@aws-sdk/client-sqs";
import { S3Client, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, UpdateCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import { scanFiles, scanUrl } from "./scanner.js";

const { SCAN_QUEUE_URL, TRIAGE_QUEUE_URL, BUCKET_NAME, TABLE_NAME } = process.env;
const REGION = process.env.AWS_REGION || "us-east-1";
const ALLOWED_TARGETS = (process.env.ALLOWED_TARGETS || "").split(",").filter(Boolean);
const MAX_TRIES = 3; // same as maxReceiveCount on scan-jobs

const sqs = new SQSClient({ region: REGION });
const s3 = new S3Client({ region: REGION });
const db = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));

async function readJson(key) {
  const obj = await s3.send(new GetObjectCommand({ Bucket: BUCKET_NAME, Key: key }));
  return JSON.parse(await obj.Body.transformToString());
}

async function updateScan(scanId, fields) {
  const names = { "#updatedAt": "updatedAt" };
  const values = { ":updatedAt": new Date().toISOString() };
  const sets = ["#updatedAt = :updatedAt"];
  for (const [k, v] of Object.entries(fields)) {
    names[`#${k}`] = k;
    values[`:${k}`] = v;
    sets.push(`#${k} = :${k}`);
  }
  await db.send(new UpdateCommand({
    TableName: TABLE_NAME,
    Key: { scanId },
    UpdateExpression: `SET ${sets.join(", ")}`,
    ConditionExpression: "attribute_exists(scanId)",
    ExpressionAttributeNames: names,
    ExpressionAttributeValues: values,
  }));
}

async function heartbeat() {
  await db.send(new PutCommand({
    TableName: TABLE_NAME,
    Item: { scanId: "HEARTBEAT#scan-worker", itemType: "HEARTBEAT", updatedAt: new Date().toISOString() },
  }));
}

async function handle(msg) {
  const tries = Number(msg.Attributes?.ApproximateReceiveCount || 1);
  let scanId;
  try {
    const job = JSON.parse(msg.Body);
    scanId = job.scanId;
    console.log(`got ${job.type} scan ${scanId} (try ${tries})`);
    await updateScan(scanId, { scanStatus: "RUNNING", attempts: tries });

    const input = await readJson(job.inputKey);
    const findings = input.type === "SAST"
      ? scanFiles(input.files)
      : await scanUrl(input.targetUrl, ALLOWED_TARGETS);

    const findingsKey = `reports/${scanId}/findings.json`;
    await s3.send(new PutObjectCommand({
      Bucket: BUCKET_NAME,
      Key: findingsKey,
      Body: JSON.stringify(findings, null, 2),
      ContentType: "application/json",
    }));

    // queue triage before marking COMPLETED. If we crash in between, the retry
    // just sends the triage job again, and triage overwrites its report, so no harm
    await sqs.send(new SendMessageCommand({
      QueueUrl: TRIAGE_QUEUE_URL,
      MessageBody: JSON.stringify({ version: 1, scanId, findingsKey }),
    }));
    await updateScan(scanId, { scanStatus: "COMPLETED", findingsKey, findingCount: findings.length, triageStatus: "PENDING" });

    await sqs.send(new DeleteMessageCommand({ QueueUrl: SCAN_QUEUE_URL, ReceiptHandle: msg.ReceiptHandle }));
    console.log(`done: ${scanId}, ${findings.length} findings, triage job queued`);
  } catch (err) {
    console.error(`failed: ${scanId ?? "bad message"} (try ${tries}): ${err.message}`);
    if (tries >= MAX_TRIES) {
      if (scanId) await updateScan(scanId, { scanStatus: "FAILED", scanError: err.message.slice(0, 200) }).catch(() => {});
      console.error(`giving up on ${scanId ?? "bad message"}, it goes to the DLQ`);
    } else {
      await sqs.send(new ChangeMessageVisibilityCommand({ QueueUrl: SCAN_QUEUE_URL, ReceiptHandle: msg.ReceiptHandle, VisibilityTimeout: 10 }));
    }
  }
}

console.log("scan-worker started, waiting for jobs...");
while (true) {
  await heartbeat();
  const { Messages = [] } = await sqs.send(new ReceiveMessageCommand({
    QueueUrl: SCAN_QUEUE_URL,
    MaxNumberOfMessages: 1,
    WaitTimeSeconds: 20,
    MessageSystemAttributeNames: ["ApproximateReceiveCount"],
  }));
  for (const msg of Messages) await handle(msg);
}