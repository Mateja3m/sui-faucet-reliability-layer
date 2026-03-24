import { execFile } from "node:child_process";

const address = process.env.SUI_ADDRESS;
const network = process.env.SUI_NETWORK || "devnet";

if (!address) {
  console.error("Missing SUI_ADDRESS env var");
  process.exit(1);
}

execFile(
  "node",
  [
    "../../bin/sui-faucet.js",
    "request",
    "--network",
    network,
    "--address",
    address,
    "--retries",
    "3"
  ],
  { cwd: new URL("..", import.meta.url).pathname },
  (error, stdout, stderr) => {
    if (stdout) process.stdout.write(stdout);
    if (stderr) process.stderr.write(stderr);

    if (error) {
      process.exit(error.code || 1);
    }

    process.exit(0);
  }
);
