import React, { useEffect, useMemo, useRef, useState } from "react";

function getDefaultApiBase() {
  if (typeof window === "undefined") return "http://127.0.0.1:8787";
  if (window.location.port === "5173") return "http://127.0.0.1:8787";
  return window.location.origin;
}

function parseEndpoints(raw) {
  return raw
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

function fmtPct(value) {
  return `${(Number(value || 0) * 100).toFixed(1)}%`;
}

function fmtMs(value) {
  return Number.isFinite(value) ? `${value} ms` : "n/a";
}

function fmtCount(value) {
  return Number.isFinite(value) ? String(value) : "0";
}

function getTopEndpoint(rows) {
  return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
}

function getStatusTone(healthz) {
  if (healthz === "ok") return "live";
  if (healthz === "down") return "down";
  return "idle";
}

function JsonBlock({ title, value }) {
  return (
    <details className="dataBlock">
      <summary>{title}</summary>
      <pre>{JSON.stringify(value, null, 2)}</pre>
    </details>
  );
}

export default function App() {
  const requestResultRef = useRef(null);
  const [apiBase, setApiBase] = useState(getDefaultApiBase);
  const [address, setAddress] = useState("");
  const [network, setNetwork] = useState("devnet");
  const [endpointsText, setEndpointsText] = useState("");
  const [maxRetries, setMaxRetries] = useState(3);
  const [timeoutMs, setTimeoutMs] = useState(8000);
  const [benchRuns, setBenchRuns] = useState(20);
  const [benchConcurrency, setBenchConcurrency] = useState(2);
  const [benchDryRun, setBenchDryRun] = useState(true);
  const [loading, setLoading] = useState({ status: false, health: false, request: false, benchmark: false });
  const [status, setStatus] = useState(null);
  const [health, setHealth] = useState(null);
  const [requestResult, setRequestResult] = useState(null);
  const [benchmarkResult, setBenchmarkResult] = useState(null);
  const [healthz, setHealthz] = useState("unknown");
  const [error, setError] = useState("");

  const endpoints = useMemo(() => parseEndpoints(endpointsText), [endpointsText]);
  const endpointRows = health?.endpoints || status?.endpoints || [];
  const recommended = status?.recommendedEndpoint || health?.recommendedEndpoint || "n/a";
  const topEndpoint = getTopEndpoint(endpointRows);
  const tone = getStatusTone(healthz);

  async function fetchJson(url, options) {
    const response = await fetch(url, options);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data?.error?.message || data?.error || `HTTP ${response.status}`);
    }
    return data;
  }

  async function refreshStatus() {
    setLoading((prev) => ({ ...prev, status: true }));
    try {
      const data = await fetchJson(`${apiBase}/api/status`);
      setStatus(data);
      setHealthz("ok");
    } catch (err) {
      setHealthz("down");
      setError(String(err?.message || err));
    } finally {
      setLoading((prev) => ({ ...prev, status: false }));
    }
  }

  async function checkHealth() {
    setError("");
    setLoading((prev) => ({ ...prev, health: true }));

    try {
      const query = new URLSearchParams({ network });
      endpoints.forEach((endpoint) => query.append("endpoint", endpoint));
      const data = await fetchJson(`${apiBase}/api/health?${query.toString()}`);
      setHealth(data);
    } catch (err) {
      setError(String(err?.message || err));
    } finally {
      setLoading((prev) => ({ ...prev, health: false }));
    }
  }

  async function requestTokens() {
    setError("");
    setLoading((prev) => ({ ...prev, request: true }));

    try {
      const response = await fetch(`${apiBase}/api/request`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          address,
          network,
          endpoints,
          maxRetries: Number(maxRetries),
          timeoutMs: Number(timeoutMs)
        })
      });

      const data = await response.json().catch(() => ({}));
      setRequestResult(data);
      if (!response.ok) {
        throw new Error(data?.error?.message || data?.error || `HTTP ${response.status}`);
      }
      await refreshStatus();
    } catch (err) {
      setError(String(err?.message || err));
      setRequestResult({ ok: false, error: String(err?.message || err) });
    } finally {
      setLoading((prev) => ({ ...prev, request: false }));
      requestResultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  async function runBenchmark() {
    setError("");
    setLoading((prev) => ({ ...prev, benchmark: true }));

    try {
      const data = await fetchJson(`${apiBase}/api/benchmark`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          network,
          endpoints,
          runs: Number(benchRuns),
          concurrency: Number(benchConcurrency),
          dryRun: benchDryRun,
          maxRetries: Number(maxRetries),
          timeoutMs: Number(timeoutMs)
        })
      });

      setBenchmarkResult(data);
      await refreshStatus();
    } catch (err) {
      setError(String(err?.message || err));
    } finally {
      setLoading((prev) => ({ ...prev, benchmark: false }));
    }
  }

  useEffect(() => {
    const ping = async () => {
      try {
        const response = await fetch(`${apiBase}/healthz`);
        setHealthz(response.ok ? "ok" : "down");
      } catch {
        setHealthz("down");
      }
    };

    ping();
    refreshStatus();
  }, [apiBase]);

  return (
    <main className={`appShell tone-${tone}`}>
      <section className="hero">
        <div className="heroCopy">
          <p className="eyebrow">Sui Onboarding Reliability Layer</p>
          <h1>One control surface for faucet health, token requests, and reliability proof.</h1>
          <p className="heroText">
            The server and the demo app now live on the same page. Start with <code>npm run serve</code>, open
            <code> http://127.0.0.1:8787</code>, and operate the full suite from here.
          </p>
        </div>

        <div className="heroPanel">
          <div className="statusRow">
            <span className={`statusDot statusDot-${tone}`} />
            <div>
              <div className="microLabel">Server health</div>
              <div className="statusValue">{healthz}</div>
            </div>
          </div>

          <div className="heroStats">
            <div className="statCard">
              <div className="microLabel">Recommended endpoint</div>
              <div className="statHeadline">{recommended}</div>
            </div>
            <div className="statCard">
              <div className="microLabel">Top score</div>
              <div className="statValue">{topEndpoint?.score ?? "n/a"}</div>
            </div>
            <div className="statCard">
              <div className="microLabel">Success rate</div>
              <div className="statValue">{fmtPct(topEndpoint?.successRate)}</div>
            </div>
            <div className="statCard">
              <div className="microLabel">P95 latency</div>
              <div className="statValue">{fmtMs(topEndpoint?.p95LatencyMs)}</div>
            </div>
          </div>
        </div>
      </section>

      {error ? <section className="alertPanel">Error: {error}</section> : null}

      <section className="commandGrid">
        <article className="controlPanel">
          <div className="sectionHeader">
            <p className="eyebrow">Controls</p>
            <h2>Run the layer</h2>
          </div>

          <label>
            API base
            <input value={apiBase} onChange={(e) => setApiBase(e.target.value)} placeholder="http://127.0.0.1:8787" />
          </label>

          <label>
            Wallet address
            <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="0x..." />
          </label>

          <div className="fieldGrid">
            <label>
              Network
              <select value={network} onChange={(e) => setNetwork(e.target.value)}>
                <option value="devnet">devnet</option>
                <option value="testnet">testnet</option>
              </select>
            </label>

            <label>
              Max retries
              <input type="number" min="0" max="20" value={maxRetries} onChange={(e) => setMaxRetries(e.target.value)} />
            </label>
          </div>

          <div className="fieldGrid">
            <label>
              Timeout (ms)
              <input type="number" min="1" max="120000" value={timeoutMs} onChange={(e) => setTimeoutMs(e.target.value)} />
            </label>

            <label>
              Benchmark runs
              <input type="number" min="1" max="200" value={benchRuns} onChange={(e) => setBenchRuns(e.target.value)} />
            </label>
          </div>

          <div className="fieldGrid">
            <label>
              Benchmark concurrency
              <input type="number" min="1" max="10" value={benchConcurrency} onChange={(e) => setBenchConcurrency(e.target.value)} />
            </label>

            <label className="toggleCard">
              <span>Dry-run benchmark</span>
              <input type="checkbox" checked={benchDryRun} onChange={(e) => setBenchDryRun(e.target.checked)} />
            </label>
          </div>

          <label>
            Endpoint overrides
            <textarea
              rows="5"
              value={endpointsText}
              onChange={(e) => setEndpointsText(e.target.value)}
              placeholder={"https://faucet.devnet.sui.io\nhttps://backup-faucet.example"}
            />
          </label>

          <div className="buttonRow">
            <button className="buttonGhost" onClick={refreshStatus} disabled={loading.status}>
              {loading.status ? "Refreshing..." : "Refresh status"}
            </button>
            <button className="buttonGhost" onClick={checkHealth} disabled={loading.health}>
              {loading.health ? "Checking..." : "Check health"}
            </button>
            <button onClick={requestTokens} disabled={loading.request}>
              {loading.request ? "Requesting..." : "Request tokens"}
            </button>
            <button onClick={runBenchmark} disabled={loading.benchmark}>
              {loading.benchmark ? "Benchmarking..." : "Run benchmark"}
            </button>
          </div>
        </article>

        <article className="metricsPanel">
          <div className="sectionHeader">
            <p className="eyebrow">Live Metrics</p>
            <h2>Endpoint scoreboard</h2>
          </div>

          <div className="scoreboard">
            {endpointRows.length === 0 ? (
              <div className="emptyState">No endpoint metrics yet. Refresh status or run a health check.</div>
            ) : (
              endpointRows.map((row, index) => (
                <div key={row.endpoint} className={`endpointCard ${index === 0 ? "endpointCardTop" : ""}`}>
                  <div className="endpointHeader">
                    <div>
                      <div className="rankPill">#{index + 1}</div>
                      <h3>{row.endpoint}</h3>
                    </div>
                    <div className="scoreBubble">{row.score}</div>
                  </div>

                  <div className="endpointMetrics">
                    <div>
                      <span>Success</span>
                      <strong>{fmtPct(row.successRate)}</strong>
                    </div>
                    <div>
                      <span>Avg</span>
                      <strong>{fmtMs(row.avgLatencyMs)}</strong>
                    </div>
                    <div>
                      <span>P95</span>
                      <strong>{fmtMs(row.p95LatencyMs)}</strong>
                    </div>
                    <div>
                      <span>429s</span>
                      <strong>{fmtCount(row.rateLimitCount)}</strong>
                    </div>
                    <div>
                      <span>5xx</span>
                      <strong>{fmtCount(row.fiveXXCount)}</strong>
                    </div>
                    <div>
                      <span>Last HTTP</span>
                      <strong>{row.lastHttpStatus ?? "n/a"}</strong>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </article>
      </section>

      <section className="resultsGrid">
        <article className="resultPanel" ref={requestResultRef}>
          <div className="sectionHeader">
            <p className="eyebrow">Requests</p>
            <h2>Latest faucet response</h2>
          </div>
          <pre>{JSON.stringify(requestResult, null, 2)}</pre>
        </article>

        <article className="resultPanel">
          <div className="sectionHeader">
            <p className="eyebrow">Benchmarks</p>
            <h2>Latest benchmark output</h2>
          </div>
          <pre>{JSON.stringify(benchmarkResult, null, 2)}</pre>
        </article>
      </section>

      <section className="dataPanel">
        <div className="sectionHeader">
          <p className="eyebrow">Diagnostics</p>
          <h2>Raw API snapshots</h2>
        </div>

        <div className="detailsGrid">
          <JsonBlock title="Status JSON" value={status} />
          <JsonBlock title="Health JSON" value={health} />
        </div>
      </section>
    </main>
  );
}
