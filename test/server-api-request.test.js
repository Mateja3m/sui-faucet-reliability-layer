import test from "node:test";
import assert from "node:assert/strict";

import { createStatusServer } from "../src/server.js";
import { startMockFaucetServer } from "./helpers/mock-faucet.js";

test("POST /api/request proxies requestTokens with local validation", async () => {
  const faucet = await startMockFaucetServer({ sequence: [200] });
  const server = await createStatusServer({
    port: 0,
    network: "devnet",
    endpoints: [faucet.url],
    allowInsecureEndpoints: true,
    probeIntervalMs: 60_000
  });

  try {
    const response = await fetch(`http://127.0.0.1:${server.port}/api/request`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        address: `0x${"1".repeat(64)}`,
        network: "devnet"
      })
    });

    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.ok, true);
    assert.equal(payload.httpStatus, 200);
  } finally {
    await server.close();
    await faucet.close();
  }
});

test("POST /api/request respects body network instead of server startup network", async () => {
  const faucet = await startMockFaucetServer({ sequence: [200] });
  const server = await createStatusServer({
    port: 0,
    network: "testnet",
    endpoints: [faucet.url],
    allowInsecureEndpoints: true,
    probeIntervalMs: 60_000
  });

  try {
    const response = await fetch(`http://127.0.0.1:${server.port}/api/request`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        address: `0x${"2".repeat(64)}`,
        network: "devnet",
        maxRetries: 0,
        timeoutMs: 150
      })
    });

    const payload = await response.json();
    assert.equal(payload.endpointUsed, "https://faucet.devnet.sui.io");
  } finally {
    await server.close();
    await faucet.close();
  }
});
