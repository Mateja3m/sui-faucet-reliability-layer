import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import http from "node:http";

import { requestTokens } from "./index.js";

function percentile(values, pct) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.ceil((pct / 100) * sorted.length) - 1;
  return sorted[Math.max(0, Math.min(idx, sorted.length - 1))];
}

function summarizeResults(results) {
  const total = results.length;
  const successCount = results.filter((entry) => entry.ok).length;
  const successRate = total === 0 ? 0 : successCount / total;
  const latencies = results.map((entry) => entry.latencyMs);
  const avgLatencyMs = latencies.length === 0 ? 0 : Math.round(latencies.reduce((sum, value) => sum + value, 0) / latencies.length);
  const p95LatencyMs = percentile(latencies, 95) || 0;
  const rateLimitedCount = results.filter((entry) => entry.httpStatus === 429 || entry.errorCode === "RATE_LIMITED").length;

  const perEndpoint = {};
  for (const row of results) {
    const key = row.endpointUsed || "unknown";
    perEndpoint[key] = (perEndpoint[key] || 0) + 1;
  }

  return {
    totalRuns: total,
    successCount,
    failureCount: total - successCount,
    successRate,
    avgLatencyMs,
    p95LatencyMs,
    rateLimitedCount,
    perEndpoint
  };
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function startDryRunFaucetServer() {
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

    calls += 1;
    if (calls % 9 === 0) {
      res.statusCode = 500;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ error: "server error" }));
      return;
    }

    if (calls % 3 === 0) {
      res.statusCode = 429;
      res.setHeader("retry-after", "0");
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ error: "rate limited" }));
      return;
    }

    res.statusCode = 200;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ txDigest: `dry-run-${calls}` }));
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

export async function runBenchmark({
  network,
  runs = 50,
  concurrency = 2,
  endpoints,
  maxRetries = 2,
  timeoutMs = 6_000,
  reportDir = path.resolve(process.cwd(), "reports"),
  dryRun = false,
  allowInsecureEndpoints = false,
  throttleMs
} = {}) {
  if (!["devnet", "testnet"].includes(network)) throw new Error("network must be devnet or testnet");
  if (!Number.isInteger(runs) || runs <= 0 || runs > 5000) throw new Error("runs must be an integer between 1 and 5000");
  if (!Number.isInteger(concurrency) || concurrency <= 0 || concurrency > 20) throw new Error("concurrency must be between 1 and 20");

  let managedDryRunServer = null;
  let effectiveEndpoints = endpoints;

  if (dryRun) {
    managedDryRunServer = await startDryRunFaucetServer();
    effectiveEndpoints = [managedDryRunServer.url];
  }

  const effectiveThrottleMs = Number.isFinite(throttleMs)
    ? Math.max(0, Math.floor(throttleMs))
    : (dryRun ? 0 : 250);

  const results = [];
  let nextIndex = 0;

  async function worker() {
    while (true) {
      const current = nextIndex;
      nextIndex += 1;
      if (current >= runs) return;

      const startedAt = Date.now();
      const result = await requestTokens({
        address: `0x${"a".repeat(64)}`,
        network,
        endpoints: effectiveEndpoints,
        maxRetries,
        timeoutMs,
        allowInsecureEndpoints: dryRun ? true : allowInsecureEndpoints
      });
      const latencyMs = Date.now() - startedAt;

      results.push({
        run: current + 1,
        ok: result.ok,
        endpointUsed: result.endpointUsed,
        httpStatus: result.httpStatus,
        errorCode: result.error?.code || null,
        latencyMs
      });

      if (effectiveThrottleMs > 0) {
        await delay(effectiveThrottleMs);
      }
    }
  }

  try {
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
  } finally {
    if (managedDryRunServer) {
      await managedDryRunServer.close();
    }
  }

  const summary = summarizeResults(results);
  const timestamp = new Date().toISOString().replace(/[.:]/g, "-");
  await mkdir(reportDir, { recursive: true });
  const reportPath = path.join(reportDir, `benchmark-${timestamp}.json`);

  const report = {
    createdAt: new Date().toISOString(),
    config: {
      network,
      runs,
      concurrency,
      endpoints: effectiveEndpoints,
      maxRetries,
      timeoutMs,
      dryRun
    },
    summary,
    results
  };

  await writeFile(reportPath, JSON.stringify(report, null, 2), "utf8");

  return {
    reportPath,
    summary,
    results
  };
}

export function formatBenchmarkSummary(summary) {
  return [
    `runs=${summary.totalRuns}`,
    `successRate=${(summary.successRate * 100).toFixed(1)}%`,
    `avgLatencyMs=${summary.avgLatencyMs}`,
    `p95LatencyMs=${summary.p95LatencyMs}`,
    `rateLimitedCount=${summary.rateLimitedCount}`,
    `perEndpoint=${JSON.stringify(summary.perEndpoint)}`
  ].join(" | ");
}
