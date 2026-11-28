import { RULES, HEADER_RULES } from "./rules.js";

export function scanFiles(files) {
  const findings = [];
  for (const { path, code } of files) {
    code.split("\n").forEach((text, i) => {
      for (const r of RULES) {
        if (r.re.test(text)) {
          findings.push({ id: `f${findings.length + 1}`, severity: r.severity, rule: r.rule, file: path, line: i + 1, message: r.message });
        }
      }
    });
  }
  return findings;
}

// the API already checks the allowlist, but the worker checks again so a
// message put on the queue by hand can't make us scan someone else's site
export async function scanUrl(url, allowed) {
  if (!allowed.some((prefix) => url.startsWith(prefix))) throw new Error("target not on allowlist");
  // no redirects, so the target can't bounce us to a site that isn't allowed
  const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(10000) });
  const findings = [];
  const add = (severity, rule, message) =>
    findings.push({ id: `f${findings.length + 1}`, severity, rule, file: url, line: 0, message });

  if (url.startsWith("http://")) add("MEDIUM", "no-https", "target is served over plain HTTP");
  for (const h of HEADER_RULES) {
    if (!res.headers.get(h.header)) add(h.severity, h.rule, `response is missing the ${h.header} header`);
  }
  const server = res.headers.get("server");
  if (server && /\d/.test(server)) add("LOW", "server-version-leak", `Server header shows the version: ${server}`);
  return findings;
}