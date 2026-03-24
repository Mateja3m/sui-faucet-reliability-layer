import test from "node:test";
import assert from "node:assert/strict";

import { requestTokens } from "../src/index.js";
import { startMockFaucetServer } from "./helpers/mock-faucet.js";

test("integration smoke: retries 429 and eventually succeeds", async () => {
  const faucet = await startMockFaucetServer({ sequence: [429, 200] });

  try {
    const result = await requestTokens({
      address: "0xabc",
      network: "devnet",
      endpoints: [faucet.url],
      maxRetries: 2,
      timeoutMs: 2_000,
      allowInsecureEndpoints: true
    });

    assert.equal(result.ok, true);
    assert.equal(result.attempts, 2);
    assert.equal(result.endpointUsed, faucet.url);
    assert.equal(result.httpStatus, 200);
  } finally {
    await faucet.close();
  }
});
