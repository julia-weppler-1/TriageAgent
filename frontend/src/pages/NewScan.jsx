import { useState } from "react";
import { createScan } from "../api.js";

const EXAMPLE_CODE = `const express = require("express");
const { exec } = require("child_process");
const app = express();
const API_KEY = "sk_live_9f8a7b6c5d4e";

// calculator endpoint
app.get("/calc", (req, res) => res.send(eval(req.query.expr)));
app.get("/ping", (req, res) => exec("ping -c 1 " + req.query.host));

console.log("test user email:", fakeUser.email);
`;

export default function NewScan() {
  const [type, setType] = useState("SAST");
  const [code, setCode] = useState("");
  const [targetUrl, setTargetUrl] = useState("http://test-target:4000/api/users");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const input = type === "SAST" ? { type, code } : { type, targetUrl };
      const { scanId } = await createScan(input);
      window.location.hash = `/scans/${scanId}`;
    } catch (err) {
      setError(err.message);
      setSubmitting(false);
    }
  }

  return (
    <main className="page-body">
      <h2 className="page-title">New Scan</h2>
      <p className="lead">
        Paste JavaScript to check it for security issues, or point the pentest tool at an allowlisted test API. Every
        finding is reviewed by AI.
      </p>

      <form onSubmit={submit}>
        <div className="toggle">
          <button type="button" className={type === "SAST" ? "active" : ""} onClick={() => setType("SAST")}>
            Code (SAST)
          </button>
          <button type="button" className={type === "PENTEST" ? "active" : ""} onClick={() => setType("PENTEST")}>
            Live API (Pentest)
          </button>
        </div>

        {type === "SAST" ? (
          <>
            <div className="label-row">
              <label htmlFor="code" className="field-label">
                JavaScript code
              </label>
              <button type="button" className="link-btn" onClick={() => setCode(EXAMPLE_CODE)}>
                Use an example
              </button>
            </div>
            <textarea
              id="code"
              className="field"
              rows={14}
              placeholder="Paste JavaScript here"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </>
        ) : (
          <>
            <label htmlFor="url" className="field-label">
              Target URL
            </label>
            <input id="url" className="field" value={targetUrl} onChange={(e) => setTargetUrl(e.target.value)} />
            <p className="hint">Only allowlisted test URLs can be scanned.</p>
          </>
        )}

        {error && <p className="error">{error}</p>}

        <div className="form-actions">
          <button type="submit" className="btn-pill" disabled={submitting || (type === "SAST" && !code.trim())}>
            {submitting ? "Submitting..." : "Start Scan"}
          </button>
        </div>
      </form>
    </main>
  );
}
