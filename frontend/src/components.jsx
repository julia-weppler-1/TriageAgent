// Small pieces shared by the pages

export function StatusTag({ status }) {
  return <span className={`tag outline status-${(status || "").toLowerCase()}`}>{status || "..."}</span>;
}

export function formatTime(iso) {
  return iso ? new Date(iso).toLocaleString() : "";
}

const SEVERITY_ORDER = { HIGH: 0, MEDIUM: 1, LOW: 2 };
const VERDICT_LABELS = { real: "Real issue", likely_false_positive: "Likely false positive", needs_review: "Needs review" };

// Laid out like the Prompts list: severity on the left, details on the right
export function FindingsList({ findings }) {
  if (findings.length === 0) return <p className="empty-state">No findings. Nice work!</p>;
  const sorted = [...findings].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);

  return (
    <>
      <div className="list-header">
        <span>Severity</span>
        <span style={{ paddingLeft: "0.75rem" }}>Findings</span>
      </div>
      {sorted.map((f) => (
        <div className="finding-row" key={f.id}>
          <div className={`finding-sev sev-${f.severity.toLowerCase()}`}>{f.severity}</div>
          <div className="finding-body">
            <p className="finding-text">{f.message}</p>
            {f.reason && (
              <p className="finding-ai">
                <strong>AI:</strong> {f.reason}
              </p>
            )}
            {f.fix && (
              <p className="finding-ai">
                <strong>Fix:</strong> {f.fix}
              </p>
            )}
            <div className="finding-meta">
              <span className="mono">{f.line ? `${f.file}:${f.line}` : f.file}</span>
              <span className="muted mono small">{f.rule}</span>
              <span className={`tag verdict-${f.verdict}`}>{VERDICT_LABELS[f.verdict] || f.verdict}</span>
            </div>
          </div>
        </div>
      ))}
    </>
  );
}
