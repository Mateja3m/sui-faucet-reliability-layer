import { normalizeEndpoints } from "./endpoints.js";
import { defaultProvider } from "./provider.js";

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function percentile(sortedValues, percentileValue) {
  if (!Array.isArray(sortedValues) || sortedValues.length === 0) return null;
  const idx = Math.ceil((percentileValue / 100) * sortedValues.length) - 1;
  return sortedValues[clamp(idx, 0, sortedValues.length - 1)];
}

export function computeEndpointScore(metrics) {
  const successRate = Number.isFinite(metrics.successRate) ? metrics.successRate : 0;
  const avgLatencyMs = Number.isFinite(metrics.avgLatencyMs) ? metrics.avgLatencyMs : 5000;
  const p95LatencyMs = Number.isFinite(metrics.p95LatencyMs) ? metrics.p95LatencyMs : 5000;
  const rateLimitCount = Number.isFinite(metrics.rateLimitCount) ? metrics.rateLimitCount : 0;
  const fiveXXCount = Number.isFinite(metrics.fiveXXCount) ? metrics.fiveXXCount : 0;

  const successComponent = successRate * 60;
  const avgLatencyScore = clamp(100 - avgLatencyMs / 30, 0, 100) * 0.25;
  const p95LatencyScore = clamp(100 - p95LatencyMs / 40, 0, 100) * 0.15;
  const penalties = Math.min(20, rateLimitCount * 2) + Math.min(20, fiveXXCount * 4);

  return Math.round(clamp(successComponent + avgLatencyScore + p95LatencyScore - penalties, 0, 100));
}

export class EndpointHealthTracker {
  constructor({ windowSize = 20 } = {}) {
    this.windowSize = windowSize;
    this.byEndpoint = new Map();
  }

  ensure(endpoint) {
    if (!this.byEndpoint.has(endpoint)) {
      this.byEndpoint.set(endpoint, {
        lastSuccessAt: null,
        lastErrorAt: null,
        lastHttpStatus: null,
        history: []
      });
    }

    return this.byEndpoint.get(endpoint);
  }

  record(endpoint, probe) {
    const state = this.ensure(endpoint);
    const at = probe.at || Date.now();
    state.lastHttpStatus = Number.isFinite(probe.status) ? probe.status : null;

    if (probe.ok) state.lastSuccessAt = at;
    else state.lastErrorAt = at;

    state.history.push({
      at,
      ok: Boolean(probe.ok),
      status: Number.isFinite(probe.status) ? probe.status : null,
      latencyMs: Number.isFinite(probe.latencyMs) ? probe.latencyMs : null
    });

    if (state.history.length > this.windowSize) {
      state.history.splice(0, state.history.length - this.windowSize);
    }
  }

  getMetrics(endpoint) {
    const state = this.ensure(endpoint);
    const history = state.history;
    const total = history.length;
    const successes = history.filter((entry) => entry.ok).length;
    const successRate = total === 0 ? 0 : successes / total;
    const latencies = history.map((entry) => entry.latencyMs).filter((value) => Number.isFinite(value));
    const sortedLatencies = [...latencies].sort((a, b) => a - b);
    const avgLatencyMs = latencies.length === 0 ? null : Math.round(latencies.reduce((sum, v) => sum + v, 0) / latencies.length);
    const p95LatencyMs = percentile(sortedLatencies, 95);
    const rateLimitCount = history.filter((entry) => entry.status === 429).length;
    const fiveXXCount = history.filter((entry) => Number.isFinite(entry.status) && entry.status >= 500).length;

    const metrics = {
      endpoint,
      lastSuccessAt: state.lastSuccessAt,
      lastErrorAt: state.lastErrorAt,
      lastHttpStatus: state.lastHttpStatus,
      sampleSize: total,
      successRate,
      avgLatencyMs,
      p95LatencyMs,
      rateLimitCount,
      fiveXXCount
    };

    return {
      ...metrics,
      score: computeEndpointScore(metrics)
    };
  }

  snapshot(endpoints) {
    const source = Array.isArray(endpoints) && endpoints.length > 0 ? endpoints : [...this.byEndpoint.keys()];
    return source.map((endpoint) => this.getMetrics(endpoint));
  }

  sortedByScore(endpoints) {
    return this.snapshot(endpoints).sort((a, b) => b.score - a.score);
  }

  recommendedEndpoint(endpoints) {
    const sorted = this.sortedByScore(endpoints);
    return sorted[0]?.endpoint || null;
  }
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

export async function probeEndpoint(endpoint, {
  network,
  timeoutMs = 4000,
  provider = defaultProvider,
  allowInsecureEndpoints = false,
  fetchFn = fetch,
  tracker
} = {}) {
  normalizeEndpoints(network, [endpoint], { allowInsecureEndpoints });

  const pathCandidates = provider.getPathCandidates(network);
  const startedAt = Date.now();
  let response;
  let parsed;
  let lastError;

  for (const path of pathCandidates) {
    try {
      const built = provider.buildProbeRequest({ endpoint, network, path });
      response = await fetchWithTimeout(built.url, built.options, timeoutMs, fetchFn);
      parsed = await provider.parseResponse(response);
      break;
    } catch (error) {
      lastError = error;
    }
  }

  const latencyMs = Date.now() - startedAt;

  if (!parsed) {
    const result = {
      endpoint,
      ok: false,
      status: null,
      latencyMs,
      errorCode: "NETWORK_ERROR",
      errorMessage: "Probe failed due to network error"
    };
    if (tracker) tracker.record(endpoint, result);
    return result;
  }

  const result = {
    endpoint,
    ok: parsed.ok,
    status: parsed.status,
    latencyMs,
    errorCode: parsed.ok ? null : (parsed.status === 429 ? "RATE_LIMITED" : (parsed.status >= 500 ? "FAUCET_DOWN" : "BAD_REQUEST")),
    errorMessage: parsed.ok ? null : `Probe failed with HTTP ${parsed.status}`,
    data: parsed.data
  };

  if (tracker) tracker.record(endpoint, result);
  if (lastError && !response) {
    result.errorMessage = lastError.message;
  }
  return result;
}

export async function probeEndpointsSnapshot({
  network,
  endpoints,
  timeoutMs = 4000,
  windowSize = 20,
  provider = defaultProvider,
  allowInsecureEndpoints = false,
  fetchFn = fetch
} = {}) {
  const normalized = normalizeEndpoints(network, endpoints, { allowInsecureEndpoints });
  const tracker = new EndpointHealthTracker({ windowSize });

  for (const endpoint of normalized) {
    await probeEndpoint(endpoint, {
      network,
      timeoutMs,
      provider,
      allowInsecureEndpoints,
      fetchFn,
      tracker
    });
  }

  const snapshot = tracker.sortedByScore(normalized);
  return {
    network,
    recommendedEndpoint: snapshot[0]?.endpoint || null,
    endpoints: snapshot
  };
}
