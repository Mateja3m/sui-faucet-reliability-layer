#!/usr/bin/env node
import { requestTokens } from "../src/index.js";
import { probeEndpointsSnapshot } from "../src/health.js";
import { createStatusServer } from "../src/server.js";
import { formatBenchmarkSummary, runBenchmark } from "../src/benchmark.js";
import { runEvidenceReport } from "../src/evidence.js";

function printUsage() {
  console.error(`Usage:
  sui-faucet request --network <devnet|testnet> --address <addr> [--amount N] [--endpoint URL] [--retries N] [--timeout N] [--strategy round-robin|score] [--allow-insecure-endpoints]
  sui-faucet health --network <devnet|testnet> [--endpoint URL] [--timeout N] [--json] [--allow-insecure-endpoints]
  sui-faucet serve --port 8787 --network <devnet|testnet> [--endpoint URL] [--probe-interval N] [--allow-insecure-endpoints]
  sui-faucet benchmark --network <devnet|testnet> --runs 50 --concurrency 2 [--endpoint URL] [--dry-run] [--json] [--allow-insecure-endpoints]
  sui-faucet evidence --network <devnet|testnet> --runs 40 [--dry-run] [--live --endpoint URL] [--json]`);
}

function parseArgs(argv) {
  const args = [...argv];
  const command = args.shift();
  const parsed = { command, endpoints: [] };

  while (args.length > 0) {
    const token = args.shift();

    if (token === "--network") parsed.network = args.shift();
    else if (token === "--address") parsed.address = args.shift();
    else if (token === "--amount") parsed.amount = Number(args.shift());
    else if (token === "--endpoint") parsed.endpoints.push(args.shift());
    else if (token === "--retries") parsed.maxRetries = Number(args.shift());
    else if (token === "--timeout") parsed.timeoutMs = Number(args.shift());
    else if (token === "--strategy") parsed.selectionStrategy = args.shift();
    else if (token === "--port") parsed.port = Number(args.shift());
    else if (token === "--probe-interval") parsed.probeIntervalMs = Number(args.shift());
    else if (token === "--runs") parsed.runs = Number(args.shift());
    else if (token === "--concurrency") parsed.concurrency = Number(args.shift());
    else if (token === "--report-dir") parsed.reportDir = args.shift();
    else if (token === "--json") parsed.json = true;
    else if (token === "--dry-run") parsed.dryRun = true;
    else if (token === "--live") parsed.live = true;
    else if (token === "--allow-insecure-endpoints") parsed.allowInsecureEndpoints = true;
    else throw new Error(`Unknown argument: ${token}`);
  }

  if (parsed.endpoints.length === 0) delete parsed.endpoints;
  return parsed;
}

function collectDigestFields(value, out = [], seen = new WeakSet()) {
  if (value == null || typeof value !== "object" || seen.has(value)) return out;
  seen.add(value);

  for (const [key, nested] of Object.entries(value)) {
    if (typeof nested === "string" && key.toLowerCase().includes("digest")) {
      out.push({ key, value: nested });
    }

    if (nested && typeof nested === "object") {
      collectDigestFields(nested, out, seen);
    }
  }

  return out;
}

function printHealthTable(health) {
  console.log(`network=${health.network}`);
  console.log(`recommendedEndpoint=${health.recommendedEndpoint || "n/a"}`);
  for (const row of health.endpoints) {
    console.log(`${row.endpoint} | score=${row.score} | successRate=${(row.successRate * 100).toFixed(1)}% | avg=${row.avgLatencyMs ?? "n/a"}ms | p95=${row.p95LatencyMs ?? "n/a"}ms | 429=${row.rateLimitCount}`);
  }
}

async function runRequest(args) {
  if (!args.network || !args.address) throw new Error("request requires --network and --address");

  let endpointScores;
  if (args.selectionStrategy === "score") {
    const health = await probeEndpointsSnapshot({
      network: args.network,
      endpoints: args.endpoints,
      timeoutMs: Number.isFinite(args.timeoutMs) ? args.timeoutMs : 4_000,
      allowInsecureEndpoints: Boolean(args.allowInsecureEndpoints)
    });

    endpointScores = Object.fromEntries(health.endpoints.map((row) => [row.endpoint, row.score]));
  }

  const result = await requestTokens({
    address: args.address,
    network: args.network,
    amount: args.amount,
    endpoints: args.endpoints,
    timeoutMs: args.timeoutMs,
    maxRetries: args.maxRetries,
    selectionStrategy: args.selectionStrategy,
    endpointScores,
    allowInsecureEndpoints: Boolean(args.allowInsecureEndpoints)
  });

  const summary = {
    ok: result.ok,
    endpointUsed: result.endpointUsed,
    attempts: result.attempts,
    status: result.httpStatus,
    digestFields: collectDigestFields(result.data),
    error: result.error
  };

  console.log(JSON.stringify(summary, null, 2));
  process.exit(result.ok ? 0 : 1);
}

async function runHealth(args) {
  const network = args.network || "devnet";
  const health = await probeEndpointsSnapshot({
    network,
    endpoints: args.endpoints,
    timeoutMs: Number.isFinite(args.timeoutMs) ? args.timeoutMs : 4_000,
    allowInsecureEndpoints: Boolean(args.allowInsecureEndpoints)
  });

  if (args.json) {
    console.log(JSON.stringify(health, null, 2));
  } else {
    printHealthTable(health);
  }
}

async function runServe(args) {
  const instance = await createStatusServer({
    port: Number.isFinite(args.port) ? args.port : 8787,
    network: args.network || "devnet",
    endpoints: args.endpoints,
    probeIntervalMs: Number.isFinite(args.probeIntervalMs) ? args.probeIntervalMs : 30_000,
    timeoutMs: Number.isFinite(args.timeoutMs) ? args.timeoutMs : 8_000,
    allowInsecureEndpoints: Boolean(args.allowInsecureEndpoints)
  });

  console.log(`Server listening on http://127.0.0.1:${instance.port}`);

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    await instance.close();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

async function runBench(args) {
  const network = args.network || "devnet";
  const output = await runBenchmark({
    network,
    runs: Number.isFinite(args.runs) ? Math.floor(args.runs) : 50,
    concurrency: Number.isFinite(args.concurrency) ? Math.floor(args.concurrency) : 2,
    endpoints: args.endpoints,
    maxRetries: Number.isFinite(args.maxRetries) ? Math.floor(args.maxRetries) : 2,
    timeoutMs: Number.isFinite(args.timeoutMs) ? Math.floor(args.timeoutMs) : 6_000,
    reportDir: args.reportDir,
    dryRun: Boolean(args.dryRun),
    allowInsecureEndpoints: Boolean(args.allowInsecureEndpoints)
  });

  if (args.json) {
    console.log(JSON.stringify(output, null, 2));
  } else {
    console.log(formatBenchmarkSummary(output.summary));
    console.log(`report=${output.reportPath}`);
  }
}

async function runEvidence(args) {
  const network = args.network || "devnet";
  const output = await runEvidenceReport({
    network,
    runs: Number.isFinite(args.runs) ? Math.floor(args.runs) : 40,
    dryRun: args.live ? false : true,
    endpoints: args.endpoints,
    reportDir: args.reportDir,
    timeoutMs: Number.isFinite(args.timeoutMs) ? Math.floor(args.timeoutMs) : 6_000,
    allowInsecureEndpoints: Boolean(args.allowInsecureEndpoints)
  });

  if (args.json) {
    console.log(JSON.stringify(output, null, 2));
  } else {
    console.log(`baselineSuccessRate=${(output.baseline.successRate * 100).toFixed(1)}%`);
    console.log(`suiteSuccessRate=${(output.suite.successRate * 100).toFixed(1)}%`);
    console.log(`successRateDelta=${output.comparison.successRateDeltaPctPoints.toFixed(1)}pp`);
    console.log(`jsonReport=${output.jsonPath}`);
    console.log(`mdReport=${output.mdPath}`);
  }
}

async function main() {
  try {
    const args = parseArgs(process.argv.slice(2));

    if (args.command === "request") return await runRequest(args);
    if (args.command === "health") return await runHealth(args);
    if (args.command === "serve") return await runServe(args);
    if (args.command === "benchmark") return await runBench(args);
    if (args.command === "evidence") return await runEvidence(args);

    throw new Error("Unknown command");
  } catch (error) {
    printUsage();
    console.error(JSON.stringify({ ok: false, error: error.message }, null, 2));
    process.exit(1);
  }
}

main();
