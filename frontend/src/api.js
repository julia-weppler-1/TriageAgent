const API_URL = (import.meta.env.VITE_API_URL || "").replace(/\/+$/, "");
export const USING_MOCK = API_URL === "";

async function request(method, path, body) {
  const res = await fetch(API_URL + path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error?.message || `Request failed (${res.status})`);
  return data;
}

// POST /scans -> { scanId, scanStatus }
export function createScan(input) {
  return USING_MOCK ? mockCreate(input) : request("POST", "/scans", input);
}

// GET /scans/{scanId} -> the scan record
export function getScan(scanId) {
  return USING_MOCK ? mockGet(scanId) : request("GET", `/scans/${encodeURIComponent(scanId)}`);
}

// GET /scans -> newest scans first
export async function listScans() {
  if (USING_MOCK) return Promise.all(Object.keys(mockScans).reverse().map(mockGet));
  const data = await request("GET", "/scans");
  return Array.isArray(data) ? data : data.scans || data.items || [];
}

// GET /health
export function getHealth() {
  return USING_MOCK ? Promise.resolve({ status: "ok" }) : request("GET", "/health");
}

// Findings come back on the scan itself, or as a pre-signed S3 link
export async function getFindings(scan) {
  if (scan.findings) return scan.findings;
  if (!scan.triageUrl) return null;
  const res = await fetch(scan.triageUrl);
  if (!res.ok) throw new Error(`Could not load findings (${res.status})`);
  return res.json();
}

const mockScans = {};
const mockFindings = [
  { id: "f1", severity: "HIGH", rule: "eval-user-input", file: "pasted.js", line: 7, message: "eval() called with req.query.expr", verdict: "real", reason: "User input goes straight into eval.", fix: "Parse the expression with a safe math library instead of eval." },
  { id: "f2", severity: "HIGH", rule: "hardcoded-secret", file: "pasted.js", line: 4, message: "API key in source", verdict: "real", reason: "Live-looking key in app code.", fix: "Load it from an environment variable." },
  { id: "f3", severity: "LOW", rule: "log-pii", file: "pasted.js", line: 11, message: "console.log of a user email", verdict: "likely_false_positive", reason: "Only runs in a test helper.", fix: "" },
];

async function mockCreate(input) {
  if (input.type === "PENTEST" && !input.targetUrl.startsWith("http://test-target:4000/")) {
    throw new Error("This URL is not on the allowlist.");
  }
  const scanId = "scn_mock_" + Date.now();
  mockScans[scanId] = {
    scanId,
    type: input.type,
    source: "dashboard",
    createdAt: new Date().toISOString(),
    ...(input.type === "PENTEST" && { targetUrl: input.targetUrl }),
  };
  return { scanId, scanStatus: "QUEUED" };
}

async function mockGet(scanId) {
  const scan = mockScans[scanId];
  if (!scan) throw new Error("No scan with that ID.");
  const age = Date.now() - Date.parse(scan.createdAt);
  if (age < 2000) return { ...scan, scanStatus: "QUEUED" };
  if (age < 4000) return { ...scan, scanStatus: "RUNNING" };
  if (age < 6000) return { ...scan, scanStatus: "COMPLETED", findingCount: 3, triageStatus: "PENDING" };
  return { ...scan, scanStatus: "COMPLETED", findingCount: 3, triageStatus: "COMPLETED", highCount: 2, aiStatus: "OK", findings: mockFindings };
}
