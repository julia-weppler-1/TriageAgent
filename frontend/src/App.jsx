import { useEffect, useState } from "react";
import { USING_MOCK, getHealth } from "./api.js";
import Home from "./pages/Home.jsx";
import NewScan from "./pages/NewScan.jsx";
import ScanDetail from "./pages/ScanDetail.jsx";
import History from "./pages/History.jsx";

function useRoute() {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const onChange = () => {
      setHash(window.location.hash);
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return hash.replace(/^#/, "") || "/";
}

export default function App() {
  const route = useRoute();
  const [apiUp, setApiUp] = useState(null);

  useEffect(() => {
    getHealth().then(() => setApiUp(true), () => setApiUp(false));
  }, []);

  const isHome = route === "/";
  let page;
  if (route.startsWith("/scans/")) page = <ScanDetail scanId={decodeURIComponent(route.slice(7))} />;
  else if (route === "/scan") page = <NewScan />;
  else if (route === "/history") page = <History />;
  else page = <Home />;

  const link = (to, label) => (
    <li>
      <a href={`#${to}`} className={`nav-link ${route === to ? "active" : ""}`}>
        {label}
      </a>
    </li>
  );

  return (
    <div className={isHome ? "home" : ""}>
      <header className="site-header">
        <nav className="nav-bar">
          {!isHome && (
            <a href="#/" className="nav-brand">
              TriageAgent
            </a>
          )}
          <ul className="nav-links">
            {link("/", "Home")}
            {link("/scan", "New Scan")}
            {link("/history", "History")}
            <li className={`api-status ${apiUp ? "up" : apiUp === false ? "down" : ""}`}>
              {USING_MOCK ? "Demo mode" : apiUp ? "API online" : apiUp === false ? "API unreachable" : "Checking API"}
            </li>
          </ul>
        </nav>
      </header>
      {page}
    </div>
  );
}
