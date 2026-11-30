// scan-api lambda: takes scan requests and queues them for the workers.
// It never talks to EC2. It only uses S3, DynamoDB and SQS.
//
// Routes (through API Gateway):
//   POST /scans            start a scan
//   GET  /scans            history, newest first
//   GET  /scans/{scanId}   one scan, with its findings once they exist
//   GET  /health           API check + when each worker was last seen

import { randomUUID } from "node:crypto";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand, GetCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { S3Client, PutObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { SQSClient, SendMessageCommand } from "@aws-sdk/client-sqs";

// created once and reused while the lambda stays warm
const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const s3 = new S3Client({});
const sqs = new SQSClient({});

const { TABLE_NAME, BUCKET_NAME, SCAN_QUEUE_URL } = process.env;
const ALLOWED_TARGETS = (process.env.ALLOWED_TARGETS || "").split(",").filter(Boolean);
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || "*";
const MAX_CODE_BYTES = 200 * 1024;
const RETENTION_DAYS = 90;
const HISTORY_LIMIT = 50;
const WORKERS = ["scan-worker", "triage-worker"];
const WORKER_TIMEOUT_MS = 5 * 60 * 1000; // a worker is "down" if we haven't heard from it in 5 min

export const handler = async (event) => {
  // the browser asks first (CORS preflight) before it sends a POST with JSON
  if (event.httpMethod === "OPTIONS") return { statusCode: 204, headers: corsHeaders(), body: "" };

  const route = `${event.httpMethod} ${event.resource}`;
  try {
    if (route === "POST /scans") return await createScan(event);
    if (route === "GET /scans") return await listScans();
    if (route === "GET /scans/{scanId}") return await getScan(event.pathParameters?.scanId);
    if (route === "GET /health") return await health();
    return error(404, "NOT_FOUND", `No route for ${route}`);
  } catch (err) {
    console.error(err);
    return error(500, "INTERNAL_ERROR", "Something went wrong.");
  }
};

async function createScan(event) {
  let body;
  try {
    body = JSON.parse(event.body || "{}");
  } catch {
    return error(400, "INVALID_JSON", "Request body must be valid JSON.");
  }

  // check the input and turn it into the format the worker expects
  let input;
  if (body.type === "SAST") {
    if (typeof body.code !== "string" || body.code.length === 0) {
      return error(400, "MISSING_CODE", "SAST scans need some code.");
    }
    if (Buffer.byteLength(body.code) > MAX_CODE_BYTES) {
      return error(400, "INPUT_TOO_LARGE", "Code must be under 200 KB.");
    }
    // dashboard pastes are stored as one file so the worker only handles one shape
    input = { version: 1, type: "SAST", files: [{ path: "pasted.js", code: body.code }] };
  } else if (body.type === "PENTEST") {
    const url = body.targetUrl;
    if (typeof url !== "string" || !ALLOWED_TARGETS.some((prefix) => url.startsWith(prefix))) {
      return error(400, "TARGET_NOT_ALLOWED", "This URL is not on the allowlist.");
    }
    input = { version: 1, type: "PENTEST", targetUrl: url };
  } else {
    return error(400, "INVALID_TYPE", "type must be SAST or PENTEST.");
  }

  const scanId = `scn_${randomUUID()}`;
  const now = new Date().toISOString();
  const inputKey = `inputs/${scanId}.json`;

  // 1. save the input first so the worker can always find it
  await s3.send(new PutObjectCommand({
    Bucket: BUCKET_NAME,
    Key: inputKey,
    Body: JSON.stringify(input),
    ContentType: "application/json",
  }));

  // 2. create the scan record, the condition stops us from overwriting an existing scan
  const item = {
    scanId,
    itemType: "SCAN",
    type: input.type,
    source: "dashboard",
    owner: "dashboard",
    inputKey,
    scanStatus: "QUEUED",
    attempts: 0,
    createdAt: now,
    updatedAt: now,
    expiresAt: Math.floor(Date.now() / 1000) + RETENTION_DAYS * 24 * 60 * 60,
    ...(input.type === "SAST" ? { fileCount: 1 } : { targetUrl: input.targetUrl }),
  };
  await db.send(new PutCommand({
    TableName: TABLE_NAME,
    Item: item,
    ConditionExpression: "attribute_not_exists(scanId)",
  }));

  // 3. queue the job last, so a worker never gets a job that has no record.
  // if this step fails the scan stays QUEUED and the reaper marks it FAILED after 60 min
  await sqs.send(new SendMessageCommand({
    QueueUrl: SCAN_QUEUE_URL,
    MessageBody: JSON.stringify({ version: 1, scanId, type: input.type, inputKey, createdAt: now }),
  }));

  return json(202, { scanId, scanStatus: "QUEUED" });
}

// history page: uses the owner-createdAt index, so it never scans the whole table
async function listScans() {
  const { Items = [] } = await db.send(new QueryCommand({
    TableName: TABLE_NAME,
    IndexName: "owner-createdAt",
    KeyConditionExpression: "#owner = :owner",
    ExpressionAttributeNames: { "#owner": "owner" }, // "owner" is a reserved word in DynamoDB
    ExpressionAttributeValues: { ":owner": "dashboard" },
    ScanIndexForward: false, // newest first
    Limit: HISTORY_LIMIT,
  }));
  return json(200, { scans: Items });
}

async function getScan(scanId) {
  if (!scanId) return error(400, "MISSING_SCAN_ID", "scanId is required.");

  const { Item } = await db.send(new GetCommand({ TableName: TABLE_NAME, Key: { scanId } }));

  // the itemType check keeps heartbeat rows from being returned as scans
  if (!Item || Item.itemType !== "SCAN") {
    return error(404, "SCAN_NOT_FOUND", "No scan with that ID.");
  }

  // add the findings once they exist: the AI report if triage finished,
  // or the raw scanner findings if triage failed. The bucket stays private.
  const reportKey = Item.triageKey || (Item.triageStatus === "FAILED" ? Item.findingsKey : null);
  if (reportKey) {
    try {
      Item.findings = await readJson(reportKey);
    } catch (err) {
      console.error(`could not read ${reportKey}: ${err.message}`);
    }
  }

  return json(200, Item);
}

// the API is up if this runs. Workers are "up" if their heartbeat row is recent.
async function health() {
  const workers = {};
  for (const name of WORKERS) {
    const { Item } = await db.send(new GetCommand({ TableName: TABLE_NAME, Key: { scanId: `HEARTBEAT#${name}` } }));
    const lastSeen = Item?.updatedAt ?? null;
    workers[name] = { lastSeen, up: lastSeen !== null && Date.now() - Date.parse(lastSeen) < WORKER_TIMEOUT_MS };
  }
  return json(200, { status: "ok", workers });
}

async function readJson(key) {
  const obj = await s3.send(new GetObjectCommand({ Bucket: BUCKET_NAME, Key: key }));
  return JSON.parse(await obj.Body.transformToString());
}

function corsHeaders() {
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  };
}

function json(statusCode, body) {
  return {
    statusCode,
    headers: { "Content-Type": "application/json", ...corsHeaders() },
    body: JSON.stringify(body),
  };
}

function error(statusCode, code, message) {
  return json(statusCode, { error: { code, message } });
}
