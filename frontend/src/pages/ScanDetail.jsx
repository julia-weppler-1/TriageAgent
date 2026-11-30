import { useEffect, useState } from "react";
import { getScan, getFindings } from "../api.js";
import { FindingsList, StatusTag, formatTime } from "../components.jsx";

// a scan is finished once it failed, or the scan and AI triage both finished
function isDone(scan) {
  if (scan.scanStatus === "FAILED") return true;
  return scan.scanStatus === "COMPLETED" && scan.triageStatus !== "PENDING";
}

export default function ScanDetail({ scanId }) {
  const [scan, setScan] = useState(null);
  const [findings, setFindings] = useState(null);
  const [error, setError] = useState("");

  // check the scan every 2 seconds until it's finished, then load the findings
  useEffect(() => {
    let timer;
    let cancelled = false;
    setScan(null);
    setFindings(null);
    setError("");

    async function check() {
      try {
        const latest = await getScan(scanId);
        if (cancelled) return;
        setScan(latest);
        if (!isDone(latest)) {
          timer = setTimeout(check, 2000);
        } else {
          const list = await getFindings(latest);
          if (!cancelled) setFindings(list);
        }
      } catch (err) {
        if (!cancelled) setError(err.message);
      }
    }

    check();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [scanId]);

  return (
    <main className="page-body">
      <a href="#/history" className="back-link">
        &larr; All scans
      </a>
      <h2 className="page-title">
        Scan <span className="scan-id">{scanId}</span>
      </h2>

      {error && <p className="error">{error}</p>}
      {!scan && !error && <p className="muted">Loading...</p>}

      {scan && (
        <>
          <p className="lead">
            {scan.type === "PENTEST" ? `Pentest of ${scan.targetUrl}` : "Code scan"}
            {scan.createdAt && ` · started ${formatTime(scan.createdAt)}`}
          </p>

          <Progress scan={scan} />

          {scan.scanError && <p className="error">Scan failed: {scan.scanError}</p>}
          {scan.triageError && <p className="error">AI triage failed: {scan.triageError}</p>}
          {scan.aiStatus === "UNAVAILABLE" && (
            <p className="notice">The AI was unavailable, so these findings have no AI verdicts.</p>
          )}

          {scan.scanStatus === "COMPLETED" && (
            <div className="stats">
              <div className="stat">
                <div className="stat-value">{scan.findingCount ?? "-"}</div>
                <div className="stat-label">Findings</div>
              </div>
              <div className="stat">
                <div className={`stat-value ${scan.highCount > 0 ? "bad" : ""}`}>{scan.highCount ?? "-"}</div>
                <div className="stat-label">High severity</div>
              </div>
              <div className="stat">
                <div className="stat-value">
                  <StatusTag status={scan.triageStatus} />
                </div>
                <div className="stat-label">AI triage</div>
              </div>
            </div>
          )}

          {findings && <FindingsList findings={findings} />}
          {isDone(scan) && scan.scanStatus === "COMPLETED" && !findings && !error && (
            <p className="empty-state">The detailed findings list isn't available from the API yet.</p>
          )}
        </>
      )}
    </main>
  );
}

function Progress({ scan }) {
  const steps = ["Queued", "Scanning", "AI triage", "Done"];
  let current = 0;
  let failed = false;
  if (scan.scanStatus === "RUNNING") current = 1;
  if (scan.scanStatus === "FAILED") [current, failed] = [1, true];
  if (scan.scanStatus === "COMPLETED") {
    if (scan.triageStatus === "PENDING") current = 2;
    else if (scan.triageStatus === "FAILED") [current, failed] = [2, true];
    else current = steps.length;
  }

  return (
    <ol className="steps">
      {steps.map((label, i) => {
        let cls = "";
        if (i < current) cls = "done";
        else if (i === current) cls = failed ? "failed" : "active";
        return (
          <li key={label} className={cls}>
            {label}
          </li>
        );
      })}
    </ol>
  );
}
