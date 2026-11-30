// simple line-by-line rules for JavaScript. Not a full scanner, the AI triage
// step is what sorts real problems from false positives.
export const RULES = [
  { rule: "eval-user-input", severity: "HIGH", re: /\beval\s*\(\s*req\./, message: "eval() called with request data" },
  { rule: "command-injection", severity: "HIGH", re: /\b(exec|execSync|spawn)\s*\([^)]*req\./, message: "shell command built from request data" },
  { rule: "sql-string-concat", severity: "HIGH", re: /(SELECT|INSERT|UPDATE|DELETE)\b.*(["'`]\s*\+\s*req\.|\$\{req\.)/i, message: "SQL query built from request data" },
  { rule: "hardcoded-secret", severity: "HIGH", re: /(api[_-]?key|secret|password|token)\s*[:=]\s*["'][^"']{8,}["']/i, message: "secret written directly in the code" },
  { rule: "insecure-random", severity: "MEDIUM", re: /Math\.random\(\)/, message: "Math.random() is not safe for tokens or ids" },
  { rule: "log-pii", severity: "LOW", re: /console\.log\([^)]*(email|password|ssn|phone)/i, message: "console.log may print personal data" },
];

// pentest checks: missing security headers on the target's response
export const HEADER_RULES = [
  { header: "content-security-policy", rule: "missing-csp", severity: "MEDIUM" },
  { header: "strict-transport-security", rule: "missing-hsts", severity: "MEDIUM" },
  { header: "x-frame-options", rule: "missing-x-frame-options", severity: "LOW" },
  { header: "x-content-type-options", rule: "missing-x-content-type-options", severity: "LOW" },
];