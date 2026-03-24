import http from "node:http";
import path from "node:path";
import { mkdir, writeFile } from "node:fs/promises";

import { requestTokens } from "./index.js";

function percentile(values, pct) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.ceil((pct / 100) * sorted.length) - 1;
  return sorted[Math.max(0, Math.min(idx, sorted.length - 1))];
}

function summarize(results) {
  const totalRuns = results.length;
  const successCount = results.filter((row) => row.ok).length;
  const successRate = totalRuns === 0 ? 0 : successCount / totalRuns;
  const failureCount = totalRuns - successCount;
  const latencies = results.map((row) => row.latencyMs);
  const avgLatencyMs = latencies.length === 0 ? 0 : Math.round(latencies.reduce((sum, v) => sum + v, 0) / latencies.length);
  const p95LatencyMs = percentile(latencies, 95) || 0;
  const rateLimitedCount = results.filter((row) => row.httpStatus === 429 || row.errorCode === "RATE_LIMITED").length;

  return {
    totalRuns,
    successCount,
    failureCount,
    successRate,
    avgLatencyMs,
    p95LatencyMs,
    rateLimitedCount
  };
}

function compareSummaries(baseline, suite) {
  return {
    successRateDeltaPctPoints: Number(((suite.successRate - baseline.successRate) * 100).toFixed(2)),
    avgLatencyDeltaMs: suite.avgLatencyMs - baseline.avgLatencyMs,
    p95LatencyDeltaMs: suite.p95LatencyMs - baseline.p95LatencyMs,
    rateLimitedDelta: suite.rateLimitedCount - baseline.rateLimitedCount
  };
}

function buildMarkdown({ network, runs, baseline, suite, comparison, notes }) {
  return [
    "# Evidence Report: Baseline vs Suite",
    "",
    `- Network: ${network}`,
    `- Runs: ${runs}`,
    "",
    "## Summary",
    "",
    "| Metric | Baseline | Suite | Delta |",
    "|---|---:|---:|---:|",
    `| Success rate | ${(baseline.successRate * 100).toFixed(1)}% | ${(suite.successRate * 100).toFixed(1)}% | ${comparison.successRateDeltaPctPoints.toFixed(1)} pp |`,
    `| Avg latency (ms) | ${baseline.avgLatencyMs} | ${suite.avgLatencyMs} | ${comparison.avgLatencyDeltaMs} |`,
    `| P95 latency (ms) | ${baseline.p95LatencyMs} | ${suite.p95LatencyMs} | ${comparison.p95LatencyDeltaMs} |`,
    `| Rate-limited count | ${baseline.rateLimitedCount} | ${suite.rateLimitedCount} | ${comparison.rateLimitedDelta} |`,
    "",
    "## Notes",
    "",
    ...notes.map((line) => `- ${line}`)
  ].join("\n");
}

function startProfileServer(statusCycle) {
  let calls = 0;

  const server = http.createServer(async (req, res) => {
    if (req.method !== "POST" || (req.url !== "/gas" && req.url !== "/v2/gas")) {
      res.statusCode = 404;
      res.end();
      return;
    }

    let body = "";
    for await (const chunk of req) body += chunk;
    const parsed = JSON.parse(body || "{}");

    if (!parsed.FixedAmountRequest?.recipient) {
      res.statusCode = 400;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ error: "bad request" }));
      return;
    }

    const status = statusCycle[calls % statusCycle.length];
    calls += 1;

    res.statusCode = status;
    res.setHeader("content-type", "application/json");

    if (status === 429) {
      res.setHeader("retry-after", "0");
      res.end(JSON.stringify({ error: "rate limited" }));
      return;
    }

    if (status >= 500) {
      res.end(JSON.stringify({ error: "server error" }));
      return;
    }

    res.end(JSON.stringify({ txDigest: `evidence-${calls}` }));
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve({
        url: `http://127.0.0.1:${address.port}`,
        close: () => new Promise((done, reject) => server.close((err) => (err ? reject(err) : done())))
      });
    });
  });
}

async function runScenario({ label, network, endpoints, runs, maxRetries, timeoutMs, selectionStrategy, endpointScores, allowInsecureEndpoints }) {
  const results = [];

  for (let i = 0; i < runs; i += 1) {
    const startedAt = Date.now();
    const output = await requestTokens({
      address: `0x${"e".repeat(64)}`,
      network,
      endpoints,
      maxRetries,
      timeoutMs,
      selectionStrategy,
      endpointScores,
      allowInsecureEndpoints
    });

    results.push({
      run: i + 1,
      label,
      ok: output.ok,
      endpointUsed: output.endpointUsed,
      httpStatus: output.httpStatus,
      errorCode: output.error?.code || null,
      latencyMs: Date.now() - startedAt
    });
  }

  return {
    label,
    summary: summarize(results),
    results
  };
}

export async function runEvidenceReport({
  network = "devnet",
  runs = 40,
  reportDir = path.resolve(process.cwd(), "reports"),
  timeoutMs = 6_000,
  dryRun = true,
  endpoints,
  allowInsecureEndpoints = false
} = {}) {
  if (!["devnet", "testnet"].includes(network)) throw new Error("network must be devnet or testnet");
  if (!Number.isInteger(runs) || runs < 5 || runs > 1000) throw new Error("runs must be integer between 5 and 1000");

  let managedServers = [];
  let baselineEndpoints = endpoints;
  let suiteEndpoints = endpoints;
  let notes;

  if (dryRun) {
    const flaky = await startProfileServer([429, 500, 429, 200]);
    const stable = await startProfileServer([200, 200, 200, 429]);
    managedServers = [flaky, stable];

    baselineEndpoints = [flaky.url];
    suiteEndpoints = [flaky.url, stable.url];
    notes = [
      "Dry-run mode uses local mock faucet profiles for deterministic comparison.",
      "Baseline uses one flaky endpoint with maxRetries=0.",
      "Suite uses failover + retries + score-based preference across two endpoints."
    ];
  } else {
    if (!Array.isArray(endpoints) || endpoints.length === 0) {
      throw new Error("live evidence mode requires --endpoint values");
    }

    baselineEndpoints = [endpoints[0]];
    suiteEndpoints = endpoints;
    notes = [
      "Live mode compares first endpoint baseline vs suite across provided endpoint set.",
      "Results depend on external faucet conditions at runtime."
    ];
  }

  const suiteScores = Object.fromEntries(suiteEndpoints.map((endpoint, idx) => [endpoint, idx === 0 ? 30 : 90]));

  try {
    const baseline = await runScenario({
      label: "baseline",
      network,
      endpoints: baselineEndpoints,
      runs,
      maxRetries: 0,
      timeoutMs,
      selectionStrategy: "round-robin",
      allowInsecureEndpoints: dryRun ? true : allowInsecureEndpoints
    });

    const suite = await runScenario({
      label: "suite",
      network,
      endpoints: suiteEndpoints,
      runs,
      maxRetries: 3,
      timeoutMs,
      selectionStrategy: "score",
      endpointScores: suiteScores,
      allowInsecureEndpoints: dryRun ? true : allowInsecureEndpoints
    });

    const comparison = compareSummaries(baseline.summary, suite.summary);
    const timestamp = new Date().toISOString().replace(/[.:]/g, "-");
    await mkdir(reportDir, { recursive: true });

    const jsonPath = path.join(reportDir, `evidence-${timestamp}.json`);
    const mdPath = path.join(reportDir, `evidence-${timestamp}.md`);

    const report = {
      createdAt: new Date().toISOString(),
      config: {
        network,
        runs,
        dryRun,
        baselineEndpoints,
        suiteEndpoints
      },
      baseline,
      suite,
      comparison,
      notes
    };

    await writeFile(jsonPath, JSON.stringify(report, null, 2), "utf8");
    await writeFile(mdPath, buildMarkdown({ network, runs, baseline: baseline.summary, suite: suite.summary, comparison, notes }), "utf8");

    return {
      jsonPath,
      mdPath,
      baseline: baseline.summary,
      suite: suite.summary,
      comparison
    };
  } finally {
    await Promise.all(managedServers.map((server) => server.close()));
  }
}
