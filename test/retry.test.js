import test from "node:test";
import assert from "node:assert/strict";

import { computeBackoffDelayMs, parseRetryAfter, shouldRetryStatus } from "../src/retry.js";

test("parseRetryAfter parses integer seconds", () => {
  assert.equal(parseRetryAfter("2"), 2000);
});

test("parseRetryAfter parses HTTP date", () => {
  const now = Date.parse("2026-01-01T00:00:00.000Z");
  const later = "Thu, 01 Jan 2026 00:00:03 GMT";
  assert.equal(parseRetryAfter(later, now), 3000);
});

test("computeBackoffDelayMs respects Retry-After when larger", () => {
  const delay = computeBackoffDelayMs(2, {
    retryAfterMs: 4000,
    jitter: false,
    baseDelayMs: 300,
    maxDelayMs: 10_000
  });

  assert.equal(delay, 4000);
});

test("computeBackoffDelayMs caps backoff by max delay", () => {
  const delay = computeBackoffDelayMs(10, {
    jitter: false,
    baseDelayMs: 1000,
    maxDelayMs: 5000
  });

  assert.equal(delay, 5000);
});

test("computeBackoffDelayMs applies deterministic jitter", () => {
  const delay = computeBackoffDelayMs(1, {
    jitter: true,
    baseDelayMs: 1000,
    maxDelayMs: 5000,
    randomFn: () => 0
  });

  assert.equal(delay, 500);
});

test("shouldRetryStatus retries 429 and 5xx", () => {
  assert.equal(shouldRetryStatus(429), true);
  assert.equal(shouldRetryStatus(503), true);
  assert.equal(shouldRetryStatus(400), false);
});
