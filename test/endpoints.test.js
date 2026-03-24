import test from "node:test";
import assert from "node:assert/strict";

import { createEndpointSelector, normalizeEndpoints } from "../src/endpoints.js";

test("normalizeEndpoints trims and strips trailing slash", () => {
  const endpoints = normalizeEndpoints("devnet", [" https://a.example/ ", "https://b.example///"]);
  assert.deepEqual(endpoints, ["https://a.example", "https://b.example/"]);
});

test("normalizeEndpoints blocks non-https by default", () => {
  assert.throws(() => normalizeEndpoints("devnet", ["http://127.0.0.1:9999"]), /Insecure endpoint blocked/);
});

test("selector rotates on network error", () => {
  const selector = createEndpointSelector(["https://a.example", "https://b.example"]);
  assert.equal(selector.current(), "https://a.example");

  selector.reportFailure({ isNetworkError: true });
  assert.equal(selector.current(), "https://b.example");
});

test("selector rotates on 5xx", () => {
  const selector = createEndpointSelector(["https://a.example", "https://b.example"]);
  selector.reportFailure({ status: 503 });
  assert.equal(selector.current(), "https://b.example");
});

test("selector rotates after repeated 429 on same endpoint", () => {
  const selector = createEndpointSelector(["https://a.example", "https://b.example"]);
  selector.reportFailure({ status: 429 });
  assert.equal(selector.current(), "https://a.example");
  selector.reportFailure({ status: 429 });
  assert.equal(selector.current(), "https://b.example");
});
