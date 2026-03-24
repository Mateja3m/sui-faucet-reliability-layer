import test from "node:test";
import assert from "node:assert/strict";

import { createStatusServer } from "../src/server.js";
import { startMockFaucetServer } from "./helpers/mock-faucet.js";

test("status server exposes /status and /api/status", async () => {
  const faucet = await startMockFaucetServer({ sequence: [200, 200] });
  const server = await createStatusServer({
    port: 0,
    network: "devnet",
    endpoints: [faucet.url],
    allowInsecureEndpoints: true,
    probeIntervalMs: 60_000
  });

  try {
    const statusRes = await fetch(`http://127.0.0.1:${server.port}/status`);
    assert.equal(statusRes.status, 200);

    const status = await statusRes.json();
    assert.equal(status.network, "devnet");
    assert.equal(Array.isArray(status.endpoints), true);
    assert.equal(status.endpoints.length > 0, true);

    const apiStatusRes = await fetch(`http://127.0.0.1:${server.port}/api/status`);
    assert.equal(apiStatusRes.status, 200);
    const apiStatus = await apiStatusRes.json();
    assert.equal(apiStatus.network, "devnet");
    assert.equal(Array.isArray(apiStatus.endpoints), true);
  } finally {
    await server.close();
    await faucet.close();
  }
});
