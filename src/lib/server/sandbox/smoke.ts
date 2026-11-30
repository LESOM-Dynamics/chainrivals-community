import { allowlist, describeEgress, hostOf, TOOLCHAIN_DOMAINS } from "./egress";
import type { SandboxProvider, SandboxSession } from "./types";
import { FORGE_STD_REF, FOUNDRY_VERSION, forgeStdUrl, projectFiles } from "./foundry/project";
import { parseForgeJson } from "./foundry/parse";

/**
 * Provider smoke test — proves a connected sandbox provider works end to end
 * without touching any chain: start a sandbox, install the toolchain, compile,
 * lock egress, run a forge test, and confirm outbound traffic is actually blocked.
 * Used by the "Test sandbox" button and `CR_SANDBOX_LIVE=1` tests.
 */

export type SmokeStepStatus = "pass" | "fail" | "skip";
export interface SmokeStep {
  id: "create" | "setup" | "lockdown" | "forge_test" | "egress_blocked" | "destroy";
  label: string;
  status: SmokeStepStatus;
  ms: number;
  detail?: string;
}
export interface SmokeResult {
  ok: boolean;
  providerId: string;
  providerName: string;
  sandboxId: string | null;
  egressEnforcement: string;
  forgeVersion: string | null;
  reusedWarmSandbox: boolean;
  steps: SmokeStep[];
  totalMs: number;
}

const SMOKE_TEST = `// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.20;
import "forge-std/Test.sol";

contract Counter { uint256 public n; function inc() external { n += 1; } }

contract HarnessTest is Test {
    function test_smoke() public {
        Counter c = new Counter();
        c.inc();
        assertEq(c.n(), 1);
        emit log_named_uint("chain_id", block.chainid);
    }
}
`;

/** Host used to prove egress is blocked after lockdown (never on any allowlist). */
const PROBE_URL = process.env.SANDBOX_SMOKE_PROBE_URL || "https://example.com";

export async function runSandboxSmokeTest(provider: SandboxProvider, opts: { poolKey?: string } = {}): Promise<SmokeResult> {
  const started = Date.now();
  const steps: SmokeStep[] = [];
  const step = async (id: SmokeStep["id"], label: string, fn: () => Promise<{ ok: boolean; detail?: string } | void>) => {
    const t = Date.now();
    try {
      const r = (await fn()) || { ok: true };
      steps.push({ id, label, status: r.ok ? "pass" : "fail", ms: Date.now() - t, ...(r.detail ? { detail: r.detail } : {}) });
      return r.ok;
    } catch (e: any) {
      steps.push({ id, label, status: "fail", ms: Date.now() - t, detail: e?.message || String(e) });
      return false;
    }
  };
  const skip = (id: SmokeStep["id"], label: string, detail: string) => steps.push({ id, label, status: "skip", ms: 0, detail });

  const stdUrl = forgeStdUrl();
  const setupEgress = allowlist(...TOOLCHAIN_DOMAINS, stdUrl ? hostOf(stdUrl) : undefined);
  let session: SandboxSession | null = null;
  let forgeVersion: string | null = null;

  const created = await step("create", "Start sandbox", async () => {
    session = await provider.create({
      timeoutMs: 8 * 60_000,
      vcpus: 2,
      egress: setupEgress,
      labels: { app: "chainrivals", purpose: "smoke-test" },
      env: { CR_FOUNDRY_VERSION: FOUNDRY_VERSION, CR_FORGE_STD_REF: FORGE_STD_REF },
      poolKey: opts.poolKey,
    });
    return { ok: true, detail: `${session.id}${session.reused ? " (warm)" : ""}` };
  });
  const s = session as SandboxSession | null;

  if (created && s) {
    const setupOk = await step("setup", "Install Foundry + compile", async () => {
      await s.writeFiles(projectFiles(SMOKE_TEST));
      const r = await s.exec("bash .cr/setup.sh", {
        timeoutMs: 5 * 60_000,
        env: {
          CR_FOUNDRY_VERSION: FOUNDRY_VERSION,
          CR_FORGE_STD_REF: FORGE_STD_REF,
          ...(stdUrl ? { CR_FORGE_STD_URL: stdUrl } : {}),
          ...(s.cacheDir ? { FORGE_STD_DIR: `${s.cacheDir}/forge-std-${FORGE_STD_REF.replace(/[^A-Za-z0-9._-]/g, "_")}` } : {}),
        },
      });
      forgeVersion = (r.stdout.match(/forge Version: [^\n]+|forge \d[^\n]*/) || [null])[0];
      return { ok: r.exitCode === 0, detail: r.exitCode === 0 ? forgeVersion || undefined : `${r.stdout}\n${r.stderr}`.trim().slice(-1500) };
    });

    let lockedDown = false;
    if (!setupOk) {
      skip("lockdown", "Lock egress", "setup failed");
    } else if (s.egressEnforcement === "dynamic" && s.setEgress) {
      lockedDown = await step("lockdown", "Lock egress (deny-all)", async () => {
        await s.setEgress!({ mode: "deny-all" });
        return { ok: true, detail: describeEgress({ mode: "deny-all" }) };
      });
    } else if (s.egressEnforcement === "static") {
      lockedDown = true;
      skip("lockdown", "Lock egress", `fixed at creation: ${describeEgress(setupEgress)}`);
    } else {
      skip("lockdown", "Lock egress", "provider cannot restrict egress");
    }

    if (setupOk) {
      await step("forge_test", "Run forge test", async () => {
        const r = await s.exec("bash .cr/run.sh && cat .cr/result.json", { timeoutMs: 3 * 60_000, env: { CR_CLI_FORK: "" } });
        const out = r.stdout.slice(r.stdout.indexOf("{"));
        const tests = parseForgeJson(out);
        const pass = Boolean(tests?.length && tests.every((t) => t.status === "Success"));
        return { ok: pass, detail: tests ? tests.map((t) => `${t.name}: ${t.status}`).join(", ") : r.stderr.slice(-800) || "no forge output" };
      });
    } else {
      skip("forge_test", "Run forge test", "setup failed");
    }

    if (lockedDown) {
      await step("egress_blocked", `Outbound blocked (${hostOf(PROBE_URL)})`, async () => {
        const r = await s.exec(`curl -sS -m 8 -o /dev/null -w "%{http_code}" ${PROBE_URL} || echo BLOCKED`, { timeoutMs: 30_000 });
        const blocked = /BLOCKED|^000/.test(r.stdout.trim()) || r.exitCode !== 0;
        return { ok: blocked, detail: blocked ? "connection refused/blocked as expected" : `reachable (HTTP ${r.stdout.trim()}) — egress NOT enforced` };
      });
    } else {
      skip("egress_blocked", "Outbound blocked", s.egressEnforcement === "none" ? (s.egressNote || "egress is not enforced by this provider") : "skipped");
    }

    await step("destroy", "Destroy sandbox", async () => {
      await s.destroy();
      return { ok: true };
    });
  } else {
    for (const [id, label] of [["setup", "Install Foundry + compile"], ["lockdown", "Lock egress"], ["forge_test", "Run forge test"], ["egress_blocked", "Outbound blocked"], ["destroy", "Destroy sandbox"]] as const) {
      skip(id, label, "sandbox did not start");
    }
  }

  const sess = session as SandboxSession | null;
  return {
    ok: steps.every((x) => x.status !== "fail"),
    providerId: provider.id,
    providerName: provider.name,
    sandboxId: sess?.id ?? null,
    egressEnforcement: sess?.egressEnforcement ?? provider.egressEnforcement,
    forgeVersion,
    reusedWarmSandbox: Boolean(sess?.reused),
    steps,
    totalMs: Date.now() - started,
  };
}
