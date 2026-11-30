/**
 * LIVE provider checks against real Vercel Sandbox / E2B / Daytona / Locci / runner accounts.
 * Skipped unless CR_SANDBOX_LIVE=1 — run with `bun run sandbox:live` (reads .env / .env.local).
 *
 * For every provider configured via env, runs the smoke test (start, install Foundry,
 * compile, lock egress, forge test, prove egress is blocked, destroy). If
 * SANDBOX_LIVE_FORK=1 and SANDBOX_RPC_URL_1 is set, also forks Ethereum mainnet and
 * checks that USDC's owner-only function is NOT callable by an arbitrary attacker.
 */
import { describe, expect, it } from "vitest";
import { createSandboxProvider, sandboxCandidatesFromEnv } from "./registry";
import type { SandboxProviderId } from "./types";
import { runSandboxSmokeTest } from "./smoke";
import { runFoundryHarness } from "./foundry/run";

const LIVE = process.env.CR_SANDBOX_LIVE === "1";

function envProviders(): Array<{ id: SandboxProviderId; creds: Record<string, string> }> {
  const only = (process.env.SANDBOX_LIVE_ONLY || "").split(",").map((x) => x.trim()).filter(Boolean);
  return sandboxCandidatesFromEnv()
    .filter((c) => !only.length || only.includes(c.id))
    .map((c) => ({ id: c.id, creds: c.credentials }));
}

const providers = LIVE ? envProviders() : [];

describe.skipIf(!LIVE)("LIVE sandbox providers", () => {
  it("has at least one provider configured", () => {
    expect(providers.length, "Set credentials for at least one provider in .env (see docs/SANDBOXES.md)").toBeGreaterThan(0);
  });

  for (const p of providers) {
    it(`${p.id}: smoke test`, async () => {
      const provider = createSandboxProvider(p.id, p.creds);
      const r = await runSandboxSmokeTest(provider, { poolKey: "live-test" });
      console.log(`\n[${p.id}] ${r.ok ? "PASS" : "FAIL"} in ${(r.totalMs / 1000).toFixed(1)}s · egress=${r.egressEnforcement} · ${r.forgeVersion || "forge ?"}`);
      for (const s of r.steps) console.log(`  ${s.status.padEnd(4)} ${s.label} ${s.ms ? `${(s.ms / 1000).toFixed(1)}s` : ""} ${s.detail ? `— ${String(s.detail).slice(0, 200)}` : ""}`);
      expect(r.steps.filter((s) => s.status === "fail")).toEqual([]);
    }, 9 * 60_000);

    it.skipIf(!(process.env.SANDBOX_LIVE_FORK === "1" && process.env.SANDBOX_RPC_URL_1))(`${p.id}: mainnet fork PoC (USDC access control holds)`, async () => {
      const provider = createSandboxProvider(p.id, p.creds);
      const r = await runFoundryHarness(
        {
          chainId: "1",
          template: "unprotected_call",
          params: { target: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", signature: "changeAdmin(address)", args: ["ATTACKER"] },
          moduleId: "watchtower",
          authorized: true,
        } as any,
        { provider, source: "env" },
      );
      console.log(`\n[${p.id}] fork PoC → ${r.outcome} (${r.isolation.rpcMode}, egress ${r.isolation.runEgress}) ${r.error || ""}`);
      expect(r.outcome).toBe("not_reproduced");
    }, 9 * 60_000);
  }
});
