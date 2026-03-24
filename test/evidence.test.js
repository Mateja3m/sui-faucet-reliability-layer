import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile } from "node:fs/promises";

import { runEvidenceReport } from "../src/evidence.js";

test("evidence report writes json+md and improves suite success rate in dry-run", async () => {
  const reportDir = await mkdtemp(path.join(os.tmpdir(), "sui-evidence-"));

  const output = await runEvidenceReport({
    network: "devnet",
    runs: 20,
    dryRun: true,
    reportDir
  });

  assert.equal(typeof output.jsonPath, "string");
  assert.equal(typeof output.mdPath, "string");
  assert.equal(output.suite.successRate >= output.baseline.successRate, true);

  const jsonReport = JSON.parse(await readFile(output.jsonPath, "utf8"));
  const markdown = await readFile(output.mdPath, "utf8");

  assert.equal(jsonReport.config.dryRun, true);
  assert.match(markdown, /Evidence Report: Baseline vs Suite/);
});
