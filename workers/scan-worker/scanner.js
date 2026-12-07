// The checks come from the course's provided tools (github.com/aanchan/cs6620),
// copied unchanged into ./provided. This file turns their results into our
// findings format and adds the safety checks we need to run them from a queue.
import { scanCode } from "./provided/sast-scanner.js";
import { runAllTests } from "./provided/pentest-tester.js";

const ONE_LOWER = { HIGH: "MEDIUM", MEDIUM: "LOW", LOW: "LOW" };

function add(list, severity, rule, file, line, message) {
  list.push({ id: `f${list.length + 1}`, severity, rule, file, line, message });
}

export function scanFiles(files) {
  const findings = [];
  const seen = new Set();
  for (const { path, code } of files) {
    for (const v of scanCode(code, path)) {
      // two patterns of the same rule can match the same line, keep one
      const key = `${v.id}|${path}|${v.line}`;
      if (seen.has(key)) continue;
      seen.add(key);
      add(findings, v.severity, v.id, path, v.line, `${v.description}: ${v.evidence}. ${v.message}`);
    }
  }
  return findings;
}

// The provided tester follows redirects, so a target could send it to a site
// that isn't on the allowlist. Only the pentest uses fetch in this worker
// (the AWS SDK has its own HTTP client), so we turn redirects off for all fetches.
const realFetch = globalThis.fetch;
globalThis.fetch = (url, opts = {}) => realFetch(url, { ...opts, redirect: "manual" });

export async function scanUrl(url, allowed) {
  // the API already checks the allowlist, but the worker checks again so a
  // message put on the queue by hand can't make us scan someone else's site
  if (!allowed.some((prefix) => url.startsWith(prefix))) throw new Error("target not on allowlist");

  const results = await runAllTests(url, { rateLimitRequests: 20 });
  if (results.every((r) => r.status === "ERROR")) {
    throw new Error(`target not reachable: ${results[0].details}`); // retry, then DLQ
  }

  const findings = [];
  if (url.startsWith("http://")) add(findings, "MEDIUM", "NO_HTTPS", url, 0, "Target is served over plain HTTP, not HTTPS.");

  for (const r of results) {
    if (r.status === "PASS") continue;
    if (r.status === "ERROR") { console.warn(`pentest ${r.id} could not run: ${r.details}`); continue; }
    // WARNING means the provided test wasn't sure, so we report it one level lower
    const severity = r.status === "WARNING" ? ONE_LOWER[r.severity] : r.severity;
    const items = r.findings.length ? r.findings : [{ issue: r.details }];
    for (const f of items) {
      const extra = f.evidence || f.recommendation || f.payload || "";
      add(findings, severity, r.id, url, 0, extra ? `${f.issue} (${extra})` : f.issue);
    }
  }
  return findings;
}