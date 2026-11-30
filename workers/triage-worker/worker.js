// triage-worker: reads jobs from the SQS triage-jobs queue, triages the findings with the LLM,
// saves the report to S3, updates the scan in DynamoDB and sends an SNS alert for HIGH findings.

import { SQSClient, ReceiveMessageCommand, DeleteMessageCommand, ChangeMessageVisibilityCommand } from "@aws-sdk/client-sqs";
import { S3Client, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, UpdateCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import { SNSClient, PublishCommand } from "@aws-sdk/client-sns";
import { SSMClient, GetParameterCommand } from "@aws-sdk/client-ssm";
import { triage } from "./llm.js";

const { TRIAGE_QUEUE_URL, BUCKET_NAME, TABLE_NAME, ALERT_TOPIC_ARN } = process.env;
const REGION = process.env.AWS_REGION || "us-east-1";
const KEY_PARAM = process.env.NEBIUS_KEY_PARAM || "/triageagent/nebius-api-key";
const MAX_TRIES = 3; // same as maxReceiveCount on the queue, after that SQS moves the job to the DLQ

const sqs = new SQSClient({ region: REGION });
const s3 = new S3Client({ region: REGION });
const sns = new SNSClient({ region: REGION });
const ssm = new SSMClient({ region: REGION });
const db = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));

// the API key lives in SSM Parameter Store, never in a file or the docker image
async function getApiKey() {
  const { Parameter } = await ssm.send(new GetParameterCommand({ Name: KEY_PARAM, WithDecryption: true }));
  return Parameter.Value;
}

async function readFindings(key) {
  const obj = await s3.send(new GetObjectCommand({ Bucket: BUCKET_NAME, Key: key }));
  return JSON.parse(await obj.Body.transformToString());
}

// only updates scans that already exist, so a bad message can't create a fake scan row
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

async function sendAlert(scanId, highs) {
  const lines = highs.map((f) => `- [${f.rule}] ${f.file}:${f.line} (${f.verdict})\n  Fix: ${f.fix}`);
  await sns.send(new PublishCommand({
    TopicArn: ALERT_TOPIC_ARN,
    Subject: `TriageAgent: ${highs.length} HIGH finding(s)`,
    Message: `Scan ${scanId} has ${highs.length} HIGH finding(s):\n\n${lines.join("\n")}`,
  }));
}

// lets the reaper see that this worker is alive
async function heartbeat() {
  await db.send(new PutCommand({
    TableName: TABLE_NAME,
    Item: { scanId: "HEARTBEAT#triage-worker", itemType: "HEARTBEAT", updatedAt: new Date().toISOString() },
  }));
}

async function handle(msg, apiKey) {
  const tries = Number(msg.Attributes?.ApproximateReceiveCount || 1);
  let scanId;
  try {
    const job = JSON.parse(msg.Body);
    scanId = job.scanId;
    console.log(`got job for ${scanId} (try ${tries})`);

    const findings = await readFindings(job.findingsKey);
        let triaged;
    let aiStatus = "OK";
    try {
      triaged = await triage(findings, apiKey);
    } catch (err) {
      if (tries < MAX_TRIES) throw err; // let SQS retry the AI first
      // last try: keep the scanner's findings and still alert, just without AI verdicts
      console.error(`AI triage unavailable, saving findings without AI: ${err.message}`);
      triaged = findings.map((f) => ({ ...f, verdict: "needs_review", reason: "AI triage unavailable", fix: "" }));
      aiStatus = "UNAVAILABLE";
    }
    const highs = triaged.filter((f) => f.severity === "HIGH");

    const triageKey = `triage/${scanId}.json`;
    await s3.send(new PutObjectCommand({
      Bucket: BUCKET_NAME,
      Key: triageKey,
      Body: JSON.stringify(triaged, null, 2),
      ContentType: "application/json",
    }));
    await updateScan(scanId, { triageStatus: "COMPLETED", triageKey, highCount: highs.length, aiStatus });
    if (highs.length > 0) await sendAlert(scanId, highs);

    await sqs.send(new DeleteMessageCommand({ QueueUrl: TRIAGE_QUEUE_URL, ReceiptHandle: msg.ReceiptHandle }));
    console.log(`done: ${scanId}, ${highs.length} HIGH, report at s3://${BUCKET_NAME}/${triageKey}`);
  } catch (err) {
    console.error(`failed: ${scanId ?? "bad message"} (try ${tries}): ${err.message}`);
    if (tries >= MAX_TRIES) {
      // last try: mark the scan FAILED so it doesn't stay PENDING forever, SQS moves the job to the DLQ
      if (scanId) await updateScan(scanId, { triageStatus: "FAILED", triageError: err.message.slice(0, 200) }).catch(() => {});
      console.error(`giving up on ${scanId ?? "bad message"}, it goes to the DLQ`);
    } else {
      // retry in 10 seconds instead of waiting the full visibility timeout
      await sqs.send(new ChangeMessageVisibilityCommand({ QueueUrl: TRIAGE_QUEUE_URL, ReceiptHandle: msg.ReceiptHandle, VisibilityTimeout: 10 }));
    }
  }
}

const apiKey = await getApiKey();
console.log("triage-worker started, waiting for jobs...");
while (true) {
  await heartbeat();
  const { Messages = [] } = await sqs.send(new ReceiveMessageCommand({
    QueueUrl: TRIAGE_QUEUE_URL,
    MaxNumberOfMessages: 1,
    WaitTimeSeconds: 20,
    MessageSystemAttributeNames: ["ApproximateReceiveCount"],
  }));
  for (const msg of Messages) await handle(msg, apiKey);
}