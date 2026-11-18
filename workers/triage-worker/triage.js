// Local test: triages a findings file and prints the result. The real worker is worker.js.

import { readFile } from "node:fs/promises";
import { triage } from "./llm.js";

const API_KEY = process.env.NEBIUS_API_KEY;
if (!API_KEY) {
  console.error("Set NEBIUS_API_KEY first");
  process.exit(1);
}

const file = process.argv[2] || "sample-findings.json";
const findings = JSON.parse(await readFile(file, "utf8"));
const triaged = await triage(findings, API_KEY);

console.log(JSON.stringify(triaged, null, 2));
console.log(`HIGH findings: ${triaged.filter((f) => f.severity === "HIGH").length}`);