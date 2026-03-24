# Security Notes

## Scope

This project is a faucet reliability tooling PoC for Sui developer onboarding flows. It does not require private keys.

## Data handling

- Do not pass private keys or seed phrases into this tool.
- Wallet addresses are public identifiers, but still avoid excessive logging.
- CLI and server responses should be treated as operational output, not secret storage.

## Endpoint safety defaults

- Faucet endpoints are restricted to `https://` by default.
- Insecure (`http://`) endpoints are blocked unless explicitly enabled with `--allow-insecure-endpoints`.
- Insecure mode is intended only for local mock testing.

## Operational guidance

- Use this tool only against trusted endpoints.
- Keep local demo server bound to localhost in development.
- Do not expose local status/demo endpoints publicly without additional auth/rate limiting controls.
