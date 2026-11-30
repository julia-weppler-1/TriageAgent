export default function Home() {
  return (
    <main className="hero">
      <div className="hero-content">
        <h1 className="hero-title">TriageAgent</h1>
        <p className="hero-body">
          Smarter security triage for every pull request. Scan your JavaScript or probe a test API, and let AI
          separate the real problems from the noise, with a suggested fix for each one.
        </p>
        <div className="hero-actions">
          <a href="#/scan" className="btn-pill">
            Start a Scan
          </a>
          <a href="#/history" className="btn-pill outline">
            View History
          </a>
        </div>
      </div>
    </main>
  );
}
