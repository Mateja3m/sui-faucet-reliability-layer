import { createEndpointSelector, normalizeEndpoints, orderEndpointsByScore } from "./endpoints.js";
import { createError, ERROR_CODES, mapExceptionToErrorCode, mapHttpStatusToErrorCode } from "./errors.js";
import { computeBackoffDelayMs, parseRetryAfter, shouldRetryStatus, sleep } from "./retry.js";
import { defaultProvider } from "./provider.js";

function validateAddress(address) {
  if (typeof address !== "string" || address.trim().length === 0) {
    throw new Error("address must be a non-empty string");
  }
}

function validateNetwork(network) {
  if (network !== "devnet" && network !== "testnet") {
    throw new Error("network must be either 'devnet' or 'testnet'");
  }
}

function toSafeMaxRetries(value) {
  if (value == null) return 4;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 20) {
    throw new Error("maxRetries must be an integer between 0 and 20");
  }
  return parsed;
}

function toSafeTimeout(value) {
  if (value == null) return 8_000;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 120_000) {
    throw new Error("timeoutMs must be a number between 1 and 120000");
  }
  return Math.floor(parsed);
}

async function fetchWithTimeout(url, options, timeoutMs, fetchFn = fetch) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetchFn(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

function buildResult({
  ok,
  endpointUsed,
  attempts,
  httpStatus,
  data,
  error
}) {
  return {
    ok,
    endpointUsed,
    attempts,
    httpStatus,
    data,
    error
  };
}

/**
 * @typedef {Object} RequestTokensParams
 * @property {string} address
 * @property {"devnet"|"testnet"} network
 * @property {number} [amount]
 * @property {string[]} [endpoints]
 * @property {number} [timeoutMs]
 * @property {number} [maxRetries]
 * @property {"round-robin"|"score"} [selectionStrategy]
 * @property {Record<string, number>} [endpointScores]
 * @property {boolean} [allowInsecureEndpoints]
 */

/**
 * @param {RequestTokensParams} params
 */
export async function requestTokens(params) {
  const {
    address,
    network,
    amount,
    endpoints,
    timeoutMs,
    maxRetries,
    selectionStrategy = "round-robin",
    endpointScores,
    allowInsecureEndpoints = false,
    provider = defaultProvider,
    fetchFn = fetch
  } = params || {};

  validateAddress(address);
  validateNetwork(network);

  if (amount != null && (!Number.isFinite(amount) || amount <= 0)) {
    throw new Error("amount must be a positive number when provided");
  }

  const normalizedEndpoints = normalizeEndpoints(network, endpoints, { allowInsecureEndpoints });
  if (normalizedEndpoints.length === 0) {
    return buildResult({
      ok: false,
      endpointUsed: "",
      attempts: 0,
      error: createError(
        ERROR_CODES.BAD_REQUEST,
        `No faucet endpoints available for network '${network}'. Provide endpoint overrides.`
      )
    });
  }

  const orderedEndpoints = selectionStrategy === "score"
    ? orderEndpointsByScore(normalizedEndpoints, endpointScores || {})
    : normalizedEndpoints;

  const safeMaxRetries = toSafeMaxRetries(maxRetries);
  const safeTimeoutMs = toSafeTimeout(timeoutMs);
  const selector = createEndpointSelector(orderedEndpoints);
  const pathCandidates = provider.getPathCandidates(network);

  let attempts = 0;
  let lastStatus;
  let lastError;

  while (attempts <= safeMaxRetries) {
    attempts += 1;
    const endpoint = selector.current();
    const path = pathCandidates[(attempts - 1) % pathCandidates.length];
    const built = provider.buildRequest({ endpoint, network, address, amount, path });

    try {
      const response = await fetchWithTimeout(built.url, built.options, safeTimeoutMs, fetchFn);
      const parsed = await provider.parseResponse(response);
      lastStatus = parsed.status;

      if (parsed.ok) {
        selector.reportSuccess();
        return buildResult({
          ok: true,
          endpointUsed: endpoint,
          attempts,
          httpStatus: parsed.status,
          data: parsed.data
        });
      }

      const errorCode = mapHttpStatusToErrorCode(parsed.status);
      lastError = createError(errorCode, `Faucet request failed with HTTP ${parsed.status}`);

      if (!shouldRetryStatus(parsed.status) || attempts > safeMaxRetries) {
        return buildResult({
          ok: false,
          endpointUsed: endpoint,
          attempts,
          httpStatus: parsed.status,
          data: parsed.data,
          error: lastError
        });
      }

      const retryAfterMs = parseRetryAfter(response.headers.get("retry-after"));
      selector.reportFailure({ status: parsed.status });
      const waitMs = computeBackoffDelayMs(attempts, { retryAfterMs });
      await sleep(waitMs);
    } catch (error) {
      const errorCode = mapExceptionToErrorCode(error);
      lastError = createError(errorCode, "Network request failed while contacting faucet");

      if (attempts > safeMaxRetries) {
        return buildResult({
          ok: false,
          endpointUsed: endpoint,
          attempts,
          error: lastError
        });
      }

      selector.reportFailure({ isNetworkError: true });
      const waitMs = computeBackoffDelayMs(attempts);
      await sleep(waitMs);
    }
  }

  return buildResult({
    ok: false,
    endpointUsed: selector.current(),
    attempts,
    httpStatus: lastStatus,
    error: lastError || createError(ERROR_CODES.UNKNOWN, "Unexpected faucet failure")
  });
}

export default {
  requestTokens
};
