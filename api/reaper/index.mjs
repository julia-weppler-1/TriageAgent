// reaper lambda: runs every 5 minutes (EventBridge) and fixes scans that got stuck,
// for example because the worker EC2 was stopped in the middle of a scan.
//
//   QUEUED    for 60+ min  -> FAILED     (the SQS job expired, nobody picked it up)
//   RUNNING   for 10+ min  -> RETRYING   (worker died, SQS will hand the job out again)
//                             FAILED     (if this was already the last try)
//   RETRYING  for 60+ min  -> FAILED     (no worker came back for it)
//   triage PENDING 30+ min -> triage FAILED (the scan findings are still shown)
//
// Every update has a condition: only change the row if it still looks exactly
// like it did when we read it. So if a worker updates the scan at the same
// moment, the worker wins and the reaper skips it.

import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, QueryCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const { TABLE_NAME } = process.env;
const MAX_TRIES = 3; // same as maxReceiveCount on scan-jobs
const MIN = 60 * 1000;

export const handler = async () => {
  const now = Date.now();
  const counts = { failed: 0, retrying: 0, triageFailed: 0, skipped: 0 };

  for (const scan of await stuck("QUEUED", now - 60 * MIN)) {
    await mark(scan, { scanStatus: "FAILED", scanError: "No worker picked up this scan in time." }, counts, "failed");
  }

  for (const scan of await stuck("RUNNING", now - 10 * MIN)) {
    if ((scan.attempts ?? 0) >= MAX_TRIES) {
      await mark(scan, { scanStatus: "FAILED", scanError: "The worker stopped on the last try." }, counts, "failed");
    } else {
      await mark(scan, { scanStatus: "RETRYING" }, counts, "retrying");
    }
  }

  for (const scan of await stuck("RETRYING", now - 60 * MIN)) {
    await mark(scan, { scanStatus: "FAILED", scanError: "No worker came back to retry this scan." }, counts, "failed");
  }

  // only look at the last day of COMPLETED scans, so this query stays small
  const pending = await stuck("COMPLETED", now - 30 * MIN, now - 24 * 60 * MIN, "PENDING");
  for (const scan of pending) {
    await mark(scan, { triageStatus: "FAILED", triageError: "AI triage did not finish in time." }, counts, "triageFailed", "triageStatus");
  }

  console.log(JSON.stringify({ reaper: counts }));
  return counts;
};

// scans in this status whose updatedAt is older than the cutoff (status-updatedAt index)
async function stuck(status, olderThan, newerThan, triageStatus) {
  const values = { ":status": status, ":cutoff": new Date(olderThan).toISOString() };
  let keyCondition = "scanStatus = :status AND updatedAt < :cutoff";
  if (newerThan) {
    values[":from"] = new Date(newerThan).toISOString();
    keyCondition = "scanStatus = :status AND updatedAt BETWEEN :from AND :cutoff";
  }
  let filter;
  if (triageStatus) {
    values[":triage"] = triageStatus;
    filter = "triageStatus = :triage";
  }

  const items = [];
  let start;
  do {
    const page = await db.send(new QueryCommand({
      TableName: TABLE_NAME,
      IndexName: "status-updatedAt",
      KeyConditionExpression: keyCondition,
      FilterExpression: filter,
      ExpressionAttributeValues: values,
      ExclusiveStartKey: start,
    }));
    items.push(...(page.Items ?? []));
    start = page.LastEvaluatedKey;
  } while (start);
  return items;
}

// conditional update: skip the scan if a worker changed it after we read it
async function mark(scan, fields, counts, label, statusField = "scanStatus") {
  const names = { "#updatedAt": "updatedAt", "#check": statusField };
  const values = {
    ":updatedAt": new Date().toISOString(),
    ":seenUpdatedAt": scan.updatedAt,
    ":seenStatus": scan[statusField],
  };
  const sets = ["#updatedAt = :updatedAt"];
  for (const [k, v] of Object.entries(fields)) {
    names[`#${k}`] = k;
    values[`:${k}`] = v;
    sets.push(`#${k} = :${k}`);
  }

  try {
    await db.send(new UpdateCommand({
      TableName: TABLE_NAME,
      Key: { scanId: scan.scanId },
      UpdateExpression: `SET ${sets.join(", ")}`,
      ConditionExpression: "#check = :seenStatus AND #updatedAt = :seenUpdatedAt",
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: values,
    }));
    counts[label]++;
    console.log(`${scan.scanId}: ${JSON.stringify(fields)}`);
  } catch (err) {
    if (err.name !== "ConditionalCheckFailedException") throw err;
    counts.skipped++; // a worker got there first, which is fine
  }
}
