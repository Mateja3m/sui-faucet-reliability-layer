import http from "node:http";

export function startMockFaucetServer({ sequence = [200], contentType = "application/json" } = {}) {
  let calls = 0;

  const server = http.createServer(async (req, res) => {
    if (req.method !== "POST" || (req.url !== "/gas" && req.url !== "/v2/gas")) {
      res.statusCode = 404;
      res.end();
      return;
    }

    let body = "";
    for await (const chunk of req) body += chunk;
    const parsed = JSON.parse(body || "{}");

    if (!parsed.FixedAmountRequest?.recipient) {
      res.statusCode = 400;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ error: "bad request" }));
      return;
    }

    const status = sequence[Math.min(calls, sequence.length - 1)];
    calls += 1;

    res.statusCode = status;
    res.setHeader("content-type", contentType);

    if (status === 200) {
      res.end(JSON.stringify({ txDigest: `ok-${calls}`, transferredGasObjects: [{ amount: 1000 }] }));
      return;
    }

    if (status === 429) {
      res.setHeader("retry-after", "0");
      res.end(JSON.stringify({ error: "rate limited" }));
      return;
    }

    if (status >= 500) {
      res.end(JSON.stringify({ error: "server error" }));
      return;
    }

    res.end(JSON.stringify({ error: `http-${status}` }));
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve({
        url: `http://127.0.0.1:${address.port}`,
        close: () => new Promise((done, reject) => server.close((err) => (err ? reject(err) : done())))
      });
    });
  });
}
