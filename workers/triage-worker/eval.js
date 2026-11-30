// Scores the AI triage against eval-set.json, where the right answers are known.
// Usage: node --env-file=.env eval.js   (pick the model with TRIAGE_MODEL=...)

import { readFile } from "node:fs/promises";
import { triage } from "./llm.js";

const model = process.env.TRIAGE_MODEL;
const set = JSON.parse(await readFile("eval-set.json", "utf8"));

// the AI never sees the expected answers
const findings = set.map(({ expected, ...f }) => f);
const started = Date.now();
const out = await triage(findings, process.env.NEBIUS_API_KEY || "none", model);
const seconds = ((Date.now() - started) / 1000).toFixed(1);

let verdictOk = 0, cweOk = 0, missedReal = 0;
for (const item of set) {
  const got = out.find((o) => o.id === item.id);
  const vOk = got.verdict === item.expected.verdict;
  const cOk = item.expected.cwe.includes(got.cwe);
  if (vOk) verdictOk++;
  if (cOk) cweOk++;
  // the dangerous mistake: a real risk dismissed as a false positive
  if (item.expected.verdict === "real" && got.verdict === "likely_false_positive") missedReal++;
  console.log(`${item.id.padEnd(4)} ${vOk ? "✓" : "✗"} verdict ${got.verdict.padEnd(22)} ${cOk ? "✓" : "✗"} cwe ${got.cwe || "-"}`);
}

console.log(`\nmodel: ${model}  time: ${seconds}s`);
console.log(`verdict accuracy: ${verdictOk}/${set.length}`);
console.log(`CWE accuracy:     ${cweOk}/${set.length}`);
console.log(`real risks dismissed as false positives: ${missedReal}`);
