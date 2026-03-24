import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { runBenchmark } from "../src/benchmark.js";

test("benchmark dry-run generates deterministic report file", async () => {
  const reportDir = await mkdtemp(path.join(os.tmpdir(), "sui-bench-"));

  const result = await runBenchmark({
    network: "devnet",
    runs: 6,
    concurrency: 2,
    dryRun: true,
    maxRetries: 1,
    timeoutMs: 2_000,
    reportDir
  });

  assert.equal(result.summary.totalRuns, 6);
  assert.equal(result.results.length, 6);

  const reportRaw = await readFile(result.reportPath, "utf8");
  const report = JSON.parse(reportRaw);

  assert.equal(report.config.dryRun, true);
  assert.equal(report.summary.totalRuns, 6);
});
