# Sui Onboarding Reliability Layer

Sui Onboarding Reliability Layer is a small Node.js + React project for making Sui onboarding more reliable when faucet infrastructure is unstable.

This repository includes:
- a reliability library for faucet requests
- a local API server
- a demo web app served from the same address as the API
- benchmark and evidence reporting
- a `sui-faucet` CLI

## What Problem It Solves

Sui faucet endpoints may return:
- `429` rate limits
- temporary `5xx` failures
- timeouts or network errors

This project adds:
- retry with backoff
- `Retry-After` support
- failover across multiple endpoints
- endpoint health scoring
- a local UI for inspection and manual testing

## What Is Implemented

- `requestTokens` reliability layer
- endpoint scoring based on success rate, latency, `429`, and `5xx`
- local server with these routes:
  - `/healthz`
  - `/status`
  - `/api/status`
  - `/api/health`
  - `/api/request`
  - `/api/benchmark`
- demo app served from the same port as the backend
- benchmark runner that writes JSON reports to `reports/`
- evidence generator that writes JSON and Markdown baseline-vs-layer comparisons
- a minimal onboarding template in `templates/minimal-onboarding-template`

## Requirements

- Node.js `18+`
- `npm`

## Quick Start

1. Install dependencies:

```bash
npm install
npm --prefix web install
```

2. Start the server and integrated demo app:

```bash
npm run serve
```

This command:
- builds the React frontend
- starts the local API server
- serves both the frontend and the API from the same address

3. Open:

- [http://127.0.0.1:8787](http://127.0.0.1:8787)

## What the Demo App Shows

The demo app is not a hardcoded mock screen. It shows real data from the local server.

It displays:
- backend server health
- the recommended faucet endpoint
- per-endpoint score, success rate, average latency, p95 latency, `429`, and `5xx`
- the latest faucet request result
- the latest benchmark result
- raw JSON responses for status and health

## Live Data vs Synthetic Data

Live data:
- `/api/status`
- `/api/health`
- `/api/request`

These use the actual runtime state of the local server and real probe/request execution.

Synthetic data:
- benchmark when dry-run is enabled
- evidence report when dry-run is enabled

In dry-run mode, the project uses a local mock faucet so results stay deterministic.

## How To Use the UI

From the main screen you can:
- switch network between `devnet` and `testnet`
- enter a wallet address
- provide custom faucet endpoint overrides
- change retry and timeout settings
- run a health check
- send a faucet request
- run a benchmark

## Local CLI

Most useful commands:

```bash
npm run health
npm run faucet -- --network devnet --address 0xYOUR_ADDRESS
npm run benchmark:dry
npm run evidence
```

You can also run the CLI directly:

```bash
node bin/sui-faucet.js health --json
node bin/sui-faucet.js request --network devnet --address 0xYOUR_ADDRESS
node bin/sui-faucet.js benchmark --network devnet --runs 20 --concurrency 2 --dry-run
node bin/sui-faucet.js evidence --network devnet --runs 40 --dry-run
```

## Separate Frontend Dev Mode

If you want a separate frontend dev server:

```bash
npm run serve
```

In another terminal:

```bash
npm run web:dev
```

Then:
- backend stays on `http://127.0.0.1:8787`
- frontend dev server runs on `http://127.0.0.1:5173`

## Testing

Run the full test suite:

```bash
npm test
```

Check syntax/lint:

```bash
npm run lint
```

Build the frontend:

```bash
npm run web:build
```

## Evidence Report

Run:

```bash
npm run evidence
```

Outputs:
- `reports/evidence-<timestamp>.json`
- `reports/evidence-<timestamp>.md`

Comparison model:
- baseline: one flaky endpoint, no retries
- layer: retries + failover + score-based endpoint preference

## Minimal Onboarding Template

Integration example:

```bash
cd templates/minimal-onboarding-template
SUI_ADDRESS=0xYOUR_ADDRESS SUI_NETWORK=devnet npm run onboarding:fund
```

This shows how a starter repository can fund a dev wallet in one onboarding step through the reliability layer.

## Security Defaults

- `https://` endpoints are used by default
- there is local in-memory rate limiting
- no private keys are required
- use `--allow-insecure-endpoints` only for local mock/testing scenarios

## Troubleshooting

If `npm run serve` does not show the latest UI:

1. Check whether an older process is still using port `8787`:

```bash
lsof -nP -iTCP:8787 -sTCP:LISTEN
```

2. Stop the old process:

```bash
kill <PID>
```

3. Start again:

```bash
npm run serve
```

If you want a clean frontend rebuild:

```bash
npm run web:build
npm run serve
```

If the browser shows extension-related messages such as `Cannot redefine property: ethereum`, those usually come from wallet extensions, not from this application.
