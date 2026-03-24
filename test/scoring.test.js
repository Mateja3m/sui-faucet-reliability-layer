import test from "node:test";
import assert from "node:assert/strict";

import { computeEndpointScore, EndpointHealthTracker } from "../src/health.js";

test("computeEndpointScore is stable for fixed metrics", () => {
  const high = computeEndpointScore({ successRate: 1, avgLatencyMs: 100, p95LatencyMs: 150, rateLimitCount: 0, fiveXXCount: 0 });
  const mid = computeEndpointScore({ successRate: 0.5, avgLatencyMs: 1000, p95LatencyMs: 1500, rateLimitCount: 3, fiveXXCount: 1 });
  const low = computeEndpointScore({ successRate: 0, avgLatencyMs: 5000, p95LatencyMs: 5000, rateLimitCount: 10, fiveXXCount: 10 });

  assert.equal(high, 99);
  assert.equal(mid, 46);
  assert.equal(low, 0);
});

test("EndpointHealthTracker computes rolling metrics", () => {
  const tracker = new EndpointHealthTracker({ windowSize: 3 });
  const endpoint = "https://faucet.example";

  tracker.record(endpoint, { ok: true, status: 200, latencyMs: 100, at: 1 });
  tracker.record(endpoint, { ok: false, status: 429, latencyMs: 500, at: 2 });
  tracker.record(endpoint, { ok: true, status: 200, latencyMs: 150, at: 3 });
  tracker.record(endpoint, { ok: false, status: 500, latencyMs: 800, at: 4 });

  const metrics = tracker.getMetrics(endpoint);

  assert.equal(metrics.sampleSize, 3);
  assert.equal(metrics.rateLimitCount, 1);
  assert.equal(metrics.fiveXXCount, 1);
  assert.equal(metrics.lastHttpStatus, 500);
  assert.equal(metrics.lastErrorAt, 4);
});
