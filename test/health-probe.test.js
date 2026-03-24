import test from "node:test";
import assert from "node:assert/strict";

import { EndpointHealthTracker, probeEndpoint } from "../src/health.js";

function makeResponse(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" }
  });
}

test("probeEndpoint parses 200, 429 and 500 responses", async () => {
  const tracker = new EndpointHealthTracker({ windowSize: 20 });

  const fetchFn = async (url) => {
    if (url.startsWith("http://ok.local")) return makeResponse(200, { txDigest: "ok" });
    if (url.startsWith("http://rl.local")) return makeResponse(429, { error: "rate limit" });
    return makeResponse(500, { error: "down" });
  };

  const ok = await probeEndpoint("http://ok.local", {
    network: "devnet",
    allowInsecureEndpoints: true,
    fetchFn,
    tracker
  });
  const rl = await probeEndpoint("http://rl.local", {
    network: "devnet",
    allowInsecureEndpoints: true,
    fetchFn,
    tracker
  });
  const down = await probeEndpoint("http://down.local", {
    network: "devnet",
    allowInsecureEndpoints: true,
    fetchFn,
    tracker
  });

  assert.equal(ok.ok, true);
  assert.equal(ok.status, 200);

  assert.equal(rl.ok, false);
  assert.equal(rl.errorCode, "RATE_LIMITED");

  assert.equal(down.ok, false);
  assert.equal(down.errorCode, "FAUCET_DOWN");

  const rlMetrics = tracker.getMetrics("http://rl.local");
  assert.equal(rlMetrics.rateLimitCount, 1);
});
