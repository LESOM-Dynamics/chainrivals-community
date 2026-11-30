#!/usr/bin/env node
/**
 * Live sandbox provider check (cross-platform).
 *   bun run sandbox:live                     # every provider configured in .env / .env.local
 *   bun run sandbox:live -- e2b,daytona      # only these
 *   SANDBOX_LIVE_FORK=1 bun run sandbox:live # also run a mainnet-fork PoC (needs SANDBOX_RPC_URL_1)
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

for (const f of [".env", ".env.local"]) {
  if (existsSync(f) && typeof process.loadEnvFile === "function") process.loadEnvFile(f);
}
const only = process.argv.slice(2).find((a) => !a.startsWith("-"));
const env = { ...process.env, CR_SANDBOX_LIVE: "1", ...(only ? { SANDBOX_LIVE_ONLY: only } : {}) };
const r = spawnSync("npx", ["vitest", "run", "src/lib/server/sandbox/live.test.ts", "--reporter=verbose"], {
  stdio: "inherit",
  env,
  shell: process.platform === "win32",
});
process.exit(r.status ?? 1);
