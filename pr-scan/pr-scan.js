// Runs inside actions/github-script. Sends the JavaScript changed in a pull
// request to TriageAgent, comments the results on the PR, and fails the
// check if any HIGH severity findings come back.

const fs = require("fs");

const JS_FILE = /\.(c|m)?js$/;
const SKIP = /(^|\/)(node_modules|dist|build|vendor)\//;
const MAX_BYTES = 200 * 1024;
const MAX_FILES = 50;
const POLL_SECONDS = Number(process.env.SCAN_POLL_SECONDS || 10);
const MARKER = "<!-- triageagent-scan -->";
const SEVERITY_ORDER = { HIGH: 0, MEDIUM: 1, LOW: 2 };

module.exports = async ({ github, context, core }) => {
  const apiUrl = (process.env.TRIAGE_API_URL || "").replace(/\/+$/, "");
  if (!apiUrl) {
    core.setFailed("TRIAGE_API_URL is not set. Add it under Settings > Secrets and variables > Actions > Variables.");
    return;
  }
  const timeoutMs = Number(process.env.SCAN_TIMEOUT_MINUTES || 10) * 60 * 1000;
  const { owner, repo } = context.repo;
  const prNumber = context.payload.pull_request.number;

  async function api(method, path, body) {
    const headers = { "Content-Type": "application/json" };
    const res = await fetch(apiUrl + path, { method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(30000) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${method} ${path} failed (${res.status}): ${data.error?.message || data.message || "no details"}`);
    return data;
  }

  // 1. find the JavaScript files this PR adds or changes
  const changed = await github.paginate(github.rest.pulls.listFiles, { owner, repo, pull_number: prNumber, per_page: 100 });
  const paths = changed
    .filter((f) => f.status !== "removed" && JS_FILE.test(f.filename) && !SKIP.test(f.filename))
    .map((f) => f.filename);

  if (paths.length === 0) {
    core.info("No JavaScript files changed, nothing to scan.");
    return;
  }

  // 2. read each file. The API keeps their paths
  const files = paths.map((path) => ({ path, code: fs.readFileSync(path, "utf8") }));
  if (files.length > MAX_FILES) {
    core.setFailed(`This PR changes ${files.length} JavaScript files. TriageAgent accepts up to ${MAX_FILES} in one scan.`);
    return;
  }
  if (files.reduce((sum, f) => sum + Buffer.byteLength(f.code), 0) > MAX_BYTES) {
    core.setFailed("The changed JavaScript is over 200 KB, which is more than TriageAgent accepts in one scan.");
    return;
  }

  // 3. start the scan. repo and prNumber mark it as a GitHub scan in History
  core.info(`Scanning ${paths.length} file(s): ${paths.join(", ")}`);
  const { scanId } = await api("POST", "/scans", { type: "SAST", files, repo: `${owner}/${repo}`, prNumber });
  core.info(`Started scan ${scanId}`);

  // 4. wait until the scan and the AI triage are both finished
  let scan;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, POLL_SECONDS * 1000));
    try {
      scan = await api("GET", `/scans/${scanId}`);
    } catch (err) {
      core.warning(`Couldn't check the scan, trying again: ${err.message}`);
      continue;
    }
    core.info(`scan: ${scan.scanStatus}, AI triage: ${scan.triageStatus || "-"}`);
    if (scan.scanStatus === "FAILED") break;
    if (scan.scanStatus === "COMPLETED" && scan.triageStatus && scan.triageStatus !== "PENDING") break;
  }

  // 5. decide the result. If we can't confirm the code is safe, the check fails.
  let title;
  let failure = "";
  if (!scan || !["COMPLETED", "FAILED"].includes(scan.scanStatus) || scan.triageStatus === "PENDING") {
    title = "⚠️ TriageAgent: scan timed out";
    failure = `Scan ${scanId} didn't finish in time. Check that the workers are running and the NAT gateway is on.`;
  } else if (scan.scanStatus === "FAILED") {
    title = "⚠️ TriageAgent: scan failed";
    failure = `Scan ${scanId} failed: ${scan.scanError || "no details"}`;
  } else if (scan.triageStatus === "FAILED") {
    title = "⚠️ TriageAgent: AI triage failed";
    failure = `AI triage for scan ${scanId} failed: ${scan.triageError || "no details"}`;
  } else if (scan.highCount > 0) {
    title = `🔴 TriageAgent: ${scan.highCount} HIGH finding${scan.highCount === 1 ? "" : "s"}`;
    failure = `${scan.highCount} HIGH severity finding(s). Fix them before merging.`;
  } else {
    title = "✅ TriageAgent: no HIGH findings";
  }

  // 6. comment on the PR (updates the same comment on every push)
  let body = `${MARKER}\n### ${title}\n\n`;
  body += `Scanned ${paths.length} JavaScript file(s) · scan \`${scanId}\``;
  if (scan?.findingCount !== undefined) body += ` · ${scan.findingCount} finding(s)`;
  body += "\n\n";

  const findings = scan?.findings;
  if (findings?.length) {
    const cell = (s) => String(s ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
    body += "| Severity | Where | Issue | AI verdict | Suggested fix |\n|---|---|---|---|---|\n";
    for (const f of [...findings].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])) {
      body += `| ${cell(f.severity)} | \`${cell(`${f.file}:${f.line}`)}\` | ${cell(f.message)} | ${cell(f.verdict)}: ${cell(f.reason)} | ${cell(f.fix)} |\n`;
    }
  } else if (failure) {
    body += failure + "\n";
  }

  await core.summary.addRaw(body).write();
  try {
    const comments = await github.paginate(github.rest.issues.listComments, { owner, repo, issue_number: prNumber, per_page: 100 });
    const old = comments.find((c) => c.body?.startsWith(MARKER));
    if (old) await github.rest.issues.updateComment({ owner, repo, comment_id: old.id, body });
    else await github.rest.issues.createComment({ owner, repo, issue_number: prNumber, body });
  } catch (err) {
    core.warning(`Couldn't comment on the PR: ${err.message}`);
  }

  if (failure) core.setFailed(failure);
};