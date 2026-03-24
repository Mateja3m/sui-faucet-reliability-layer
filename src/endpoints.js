const DEFAULT_ENDPOINTS = {
  devnet: ["https://faucet.devnet.sui.io"],
  testnet: ["https://faucet.testnet.sui.io"]
};

export function getDefaultEndpoints(network) {
  return DEFAULT_ENDPOINTS[network] ? [...DEFAULT_ENDPOINTS[network]] : [];
}

export function validateEndpointUrl(rawUrl, { allowInsecureEndpoints = false } = {}) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl));
  } catch {
    throw new Error(`Invalid endpoint URL: ${rawUrl}`);
  }

  if (!allowInsecureEndpoints && parsed.protocol !== "https:") {
    throw new Error(`Insecure endpoint blocked: ${rawUrl}. Use --allow-insecure-endpoints to override.`);
  }

  if (!["https:", "http:"].includes(parsed.protocol)) {
    throw new Error(`Unsupported endpoint protocol: ${parsed.protocol}`);
  }

  parsed.pathname = parsed.pathname.replace(/\/$/, "");
  if (!parsed.pathname) parsed.pathname = "";
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString().replace(/\/$/, "");
}

export function normalizeEndpoints(network, endpoints, options = {}) {
  const source = Array.isArray(endpoints) && endpoints.length > 0 ? endpoints : getDefaultEndpoints(network);

  return source
    .map((url) => String(url).trim())
    .filter(Boolean)
    .map((url) => validateEndpointUrl(url, options));
}

export function createEndpointSelector(endpoints) {
  if (!Array.isArray(endpoints) || endpoints.length === 0) {
    throw new Error("At least one faucet endpoint is required");
  }

  let index = 0;
  const rateLimitedStreak = new Map(endpoints.map((endpoint) => [endpoint, 0]));

  function current() {
    return endpoints[index];
  }

  function rotate() {
    index = (index + 1) % endpoints.length;
    return current();
  }

  function reportSuccess() {
    rateLimitedStreak.set(current(), 0);
  }

  function reportFailure({ status, isNetworkError = false }) {
    const endpoint = current();

    if (isNetworkError || status >= 500) {
      rateLimitedStreak.set(endpoint, 0);
      return rotate();
    }

    if (status === 429) {
      const nextCount = (rateLimitedStreak.get(endpoint) || 0) + 1;
      rateLimitedStreak.set(endpoint, nextCount);
      if (nextCount >= 2) {
        rateLimitedStreak.set(endpoint, 0);
        return rotate();
      }
      return endpoint;
    }

    rateLimitedStreak.set(endpoint, 0);
    return endpoint;
  }

  return {
    current,
    rotate,
    reportSuccess,
    reportFailure,
    snapshot() {
      return {
        current: current(),
        index,
        rateLimitedStreak: Object.fromEntries(rateLimitedStreak)
      };
    }
  };
}

export function orderEndpointsByScore(endpoints, endpointScores = {}) {
  const withScores = endpoints.map((endpoint, idx) => ({
    endpoint,
    score: Number.isFinite(endpointScores[endpoint]) ? endpointScores[endpoint] : 0,
    idx
  }));

  withScores.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.idx - b.idx;
  });

  return withScores.map((row) => row.endpoint);
}
