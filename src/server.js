import http from "node:http";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { requestTokens } from "./index.js";
import { EndpointHealthTracker, probeEndpoint, probeEndpointsSnapshot } from "./health.js";
import { normalizeEndpoints } from "./endpoints.js";
import { runBenchmark } from "./benchmark.js";

function htmlEscape(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIST_DIR = path.resolve(__dirname, "../web/dist");

const CONTENT_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon"
};

async function tryServeStaticAsset(res, pathname) {
  const relativePath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const filePath = path.resolve(WEB_DIST_DIR, relativePath);

  if (!filePath.startsWith(WEB_DIST_DIR)) {
    return false;
  }

  try {
    const data = await readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    res.statusCode = 200;
    res.setHeader("content-type", CONTENT_TYPES[ext] || "application/octet-stream");
    res.end(data);
    return true;
  } catch {
    return false;
  }
}

function isValidAddress(address) {
  return typeof address === "string" && /^0x[a-fA-F0-9]{40,128}$/.test(address);
}

function getClientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0].trim();
  }

  return req.socket.remoteAddress || "unknown";
}

function applyCorsHeaders(req, res) {
  const origin = req.headers.origin;
  if (typeof origin !== "string" || !origin) return;

  const isLocalOrigin = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  if (!isLocalOrigin) return;

  res.setHeader("access-control-allow-origin", origin);
  res.setHeader("vary", "origin");
  res.setHeader("access-control-allow-methods", "GET,POST,OPTIONS");
  res.setHeader("access-control-allow-headers", "content-type");
}

function createRateLimiter({ max = 5, windowMs = 60_000 } = {}) {
  const hits = new Map();

  return {
    isAllowed(key) {
      const now = Date.now();
      const existing = hits.get(key) || [];
      const recent = existing.filter((timestamp) => now - timestamp < windowMs);

      if (recent.length >= max) {
        hits.set(key, recent);
        return false;
      }

      recent.push(now);
      hits.set(key, recent);
      return true;
    }
  };
}

async function readJsonBody(req, { maxBytes = 32_000 } = {}) {
  let body = "";

  for await (const chunk of req) {
    body += chunk;
    if (body.length > maxBytes) {
      throw new Error("Request body too large");
    }
  }

  if (!body.trim()) return {};
  return JSON.parse(body);
}

export async function createStatusServer({
  port = 8787,
  network = "devnet",
  endpoints,
  probeIntervalMs = 30_000,
  timeoutMs = 8_000,
  allowInsecureEndpoints = false
} = {}) {
  const configuredEndpoints = normalizeEndpoints(network, endpoints, { allowInsecureEndpoints });
  const tracker = new EndpointHealthTracker({ windowSize: 20 });
  const limiter = createRateLimiter({ max: 5, windowMs: 60_000 });

  let lastProbeAt = null;

  function resolveRequestEndpoints(reqNetwork, candidateEndpoints) {
    if (Array.isArray(candidateEndpoints) && candidateEndpoints.length > 0) {
      return normalizeEndpoints(reqNetwork, candidateEndpoints, { allowInsecureEndpoints });
    }

    // When request network differs from server startup network, use that network's defaults.
    if (reqNetwork !== network) {
      return undefined;
    }

    return configuredEndpoints;
  }

  async function runProbeCycle() {
    for (const endpoint of configuredEndpoints) {
      await probeEndpoint(endpoint, {
        network,
        timeoutMs,
        allowInsecureEndpoints,
        tracker
      });
    }
    lastProbeAt = Date.now();
  }

  await runProbeCycle().catch(() => {
    lastProbeAt = Date.now();
  });

  const interval = setInterval(() => {
    runProbeCycle().catch(() => {});
  }, Math.max(5_000, probeIntervalMs));

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const isApiRoute = url.pathname.startsWith("/api/");

    try {
      if (isApiRoute) {
        applyCorsHeaders(req, res);
      }

      if (req.method === "OPTIONS" && isApiRoute) {
        res.statusCode = 204;
        res.end();
        return;
      }

      if (req.method === "GET" && url.pathname === "/healthz") {
        res.statusCode = 200;
        res.setHeader("content-type", "text/plain; charset=utf-8");
        res.end("ok");
        return;
      }

      if (req.method === "GET" && url.pathname === "/status") {
        const snapshot = tracker.sortedByScore(configuredEndpoints);
        const payload = {
          network,
          recommendedEndpoint: snapshot[0]?.endpoint || null,
          endpoints: snapshot,
          lastProbeAt
        };

        res.statusCode = 200;
        res.setHeader("content-type", "application/json; charset=utf-8");
        res.end(JSON.stringify(payload));
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/status") {
        const snapshot = tracker.sortedByScore(configuredEndpoints);
        const payload = {
          network,
          recommendedEndpoint: snapshot[0]?.endpoint || null,
          endpoints: snapshot,
          lastProbeAt
        };

        res.statusCode = 200;
        res.setHeader("content-type", "application/json; charset=utf-8");
        res.end(JSON.stringify(payload));
        return;
      }

      if (req.method === "GET" && (url.pathname === "/" || url.pathname.startsWith("/assets/") || url.pathname === "/favicon.ico")) {
        const served = await tryServeStaticAsset(res, url.pathname);
        if (served) return;
      }

      if (req.method === "GET" && url.pathname === "/") {
        const snapshot = tracker.sortedByScore(configuredEndpoints);
        const recommended = snapshot[0]?.endpoint || "n/a";

        res.statusCode = 200;
        res.setHeader("content-type", "text/html; charset=utf-8");
        res.end(`<!doctype html><html><body><h1>Sui Onboarding Reliability Layer</h1><p>Recommended endpoint: ${htmlEscape(recommended)}</p><p>Frontend build not found. Run <code>npm --prefix web run build</code> or use <code>npm run serve</code>.</p><p><a href="/status" target="_blank" rel="noopener noreferrer">/status</a></p></body></html>`);
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/health") {
        const requestedNetwork = url.searchParams.get("network") || network;
        const endpointOverrides = url.searchParams.getAll("endpoint").filter(Boolean);
        const requestEndpoints = resolveRequestEndpoints(requestedNetwork, endpointOverrides);
        const data = await probeEndpointsSnapshot({
          network: requestedNetwork,
          endpoints: requestEndpoints,
          timeoutMs,
          allowInsecureEndpoints
        });

        res.statusCode = 200;
        res.setHeader("content-type", "application/json; charset=utf-8");
        res.end(JSON.stringify(data));
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/request") {
        const ip = getClientIp(req);
        if (!limiter.isAllowed(ip)) {
          res.statusCode = 429;
          res.setHeader("content-type", "application/json; charset=utf-8");
          res.end(JSON.stringify({ ok: false, error: { code: "RATE_LIMITED", message: "Too many local requests" } }));
          return;
        }

        const body = await readJsonBody(req);
        const address = body.address;
        const reqNetwork = body.network || network;

        if (!isValidAddress(address)) {
          res.statusCode = 400;
          res.setHeader("content-type", "application/json; charset=utf-8");
          res.end(JSON.stringify({ ok: false, error: { code: "BAD_REQUEST", message: "Invalid address format" } }));
          return;
        }

        const bodyEndpoints = resolveRequestEndpoints(reqNetwork, body.endpoints);
        const result = await requestTokens({
          address,
          network: reqNetwork,
          endpoints: bodyEndpoints,
          maxRetries: Number.isInteger(body.maxRetries) ? body.maxRetries : 3,
          timeoutMs: Number.isFinite(body.timeoutMs) ? body.timeoutMs : timeoutMs,
          allowInsecureEndpoints
        });

        res.statusCode = result.ok ? 200 : 502;
        res.setHeader("content-type", "application/json; charset=utf-8");
        res.end(JSON.stringify(result));
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/benchmark") {
        const ip = getClientIp(req);
        if (!limiter.isAllowed(ip)) {
          res.statusCode = 429;
          res.setHeader("content-type", "application/json; charset=utf-8");
          res.end(JSON.stringify({ ok: false, error: { code: "RATE_LIMITED", message: "Too many local requests" } }));
          return;
        }

        const body = await readJsonBody(req);
        const reqNetwork = body.network || network;
        const runs = Number.isInteger(body.runs) ? body.runs : 20;
        const concurrency = Number.isInteger(body.concurrency) ? body.concurrency : 2;

        if (runs < 1 || runs > 200) {
          res.statusCode = 400;
          res.setHeader("content-type", "application/json; charset=utf-8");
          res.end(JSON.stringify({ ok: false, error: { code: "BAD_REQUEST", message: "runs must be 1..200 for API benchmark" } }));
          return;
        }

        if (concurrency < 1 || concurrency > 10) {
          res.statusCode = 400;
          res.setHeader("content-type", "application/json; charset=utf-8");
          res.end(JSON.stringify({ ok: false, error: { code: "BAD_REQUEST", message: "concurrency must be 1..10 for API benchmark" } }));
          return;
        }

        const resolvedEndpoints = resolveRequestEndpoints(reqNetwork, body.endpoints);
        const output = await runBenchmark({
          network: reqNetwork,
          runs,
          concurrency,
          endpoints: resolvedEndpoints,
          dryRun: body.dryRun !== false,
          maxRetries: Number.isInteger(body.maxRetries) ? body.maxRetries : 1,
          timeoutMs: Number.isFinite(body.timeoutMs) ? body.timeoutMs : timeoutMs,
          allowInsecureEndpoints
        });

        res.statusCode = 200;
        res.setHeader("content-type", "application/json; charset=utf-8");
        res.end(JSON.stringify(output));
        return;
      }

      res.statusCode = 404;
      res.setHeader("content-type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ error: "Not Found" }));
    } catch (error) {
      res.statusCode = 500;
      res.setHeader("content-type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ error: error.message }));
    }
  });

  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));

  async function close() {
    clearInterval(interval);
    await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }

  return {
    port: server.address().port,
    close
  };
}
