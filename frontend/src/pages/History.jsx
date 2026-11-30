import { useEffect, useState } from "react";
import { listScans } from "../api.js";
import { StatusTag, formatTime } from "../components.jsx";

export default function History() {
  const [scans, setScans] = useState(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [type, setType] = useState("");
  const [status, setStatus] = useState("");

  async function load() {
    setError("");
    try {
      setScans(await listScans());
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => {
    load();
  }, []);

  function openScan(e) {
    e.preventDefault();
    if (search.trim()) window.location.hash = `/scans/${search.trim()}`;
  }

  const shown = (scans || []).filter(
    (s) =>
      s.scanId.includes(search.trim()) && (!type || s.type === type) && (!status || s.scanStatus === status),
  );

  return (
    <main className="page-body">
      <h2 className="page-title">History</h2>
      <p className="lead">Every scan from the dashboard and from GitHub pull requests, newest first.</p>

      <form className="filters-bar" onSubmit={openScan}>
        <input
          className="field search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search or open a scan ID"
        />
        <span className="filters-label">Filters</span>
        <select className="field" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">Type</option>
          <option value="SAST">SAST</option>
          <option value="PENTEST">Pentest</option>
        </select>
        <select className="field" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Status</option>
          <option value="QUEUED">Queued</option>
          <option value="RUNNING">Running</option>
          <option value="RETRYING">Retrying</option>
          <option value="COMPLETED">Completed</option>
          <option value="FAILED">Failed</option>
        </select>
        <button type="button" className="btn-pill outline small push-right" onClick={load}>
          Refresh
        </button>
      </form>

      {error && <p className="error">Couldn't load history: {error}</p>}
      {!scans && !error && <p className="muted">Loading...</p>}

      {scans && (
        <>
          <div className="history-header">
            <span>Status</span>
            <span>Scan</span>
            <span>Started</span>
            <span>Type</span>
            <span>Findings</span>
            <span>High</span>
          </div>
          {shown.map((s) => (
            <div className="history-row" key={s.scanId}>
              <span>
                <StatusTag status={s.scanStatus} />
              </span>
              <a href={`#/scans/${s.scanId}`} className="mono">
                {s.scanId}
              </a>
              <span>
                {formatTime(s.createdAt)}
                {s.source && <div className="muted small">from {s.source}</div>}
              </span>
              <span>{s.type}</span>
              <span className="num">{s.findingCount ?? "-"}</span>
              <span className={`num ${s.highCount > 0 ? "sev-high" : ""}`}>{s.highCount ?? "-"}</span>
            </div>
          ))}
          {shown.length === 0 && (
            <p className="empty-state">
              {scans.length === 0 ? (
                <>
                  No scans yet. <a href="#/scan">Start one</a>.
                </>
              ) : (
                "No scans match these filters."
              )}
            </p>
          )}
        </>
      )}
    </main>
  );
}
