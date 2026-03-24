const DEFAULT_BASE_DELAY_MS = 300;
const DEFAULT_MAX_DELAY_MS = 5_000;

export function parseRetryAfter(headerValue, nowMs = Date.now()) {
  if (!headerValue) return null;

  const trimmed = String(headerValue).trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.floor(seconds * 1000);
  }

  const dateMs = Date.parse(trimmed);
  if (!Number.isNaN(dateMs)) {
    return Math.max(0, dateMs - nowMs);
  }

  return null;
}

export function computeBackoffDelayMs(
  attempt,
  {
    retryAfterMs = null,
    baseDelayMs = DEFAULT_BASE_DELAY_MS,
    maxDelayMs = DEFAULT_MAX_DELAY_MS,
    jitter = true,
    randomFn = Math.random
  } = {}
) {
  const exponentDelay = Math.min(maxDelayMs, baseDelayMs * 2 ** Math.max(0, attempt - 1));
  const floor = retryAfterMs == null ? exponentDelay : Math.max(exponentDelay, retryAfterMs);

  if (!jitter) return floor;

  const jitterFactor = 0.5 + randomFn() * 0.5;
  return Math.min(maxDelayMs, Math.floor(floor * jitterFactor));
}

export function shouldRetryStatus(status) {
  return status === 429 || status >= 500;
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
