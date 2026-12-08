import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { CHAINS_BY_ID } from "@/adapters/registry";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { allowlist, describeEgress, hostOf, TOOLCHAIN_DOMAINS } from "../egress";
import { resolveRpcAccess } from "../rpcRelay";
import type { EgressEnforcement, EgressPolicy, SandboxProvider, SandboxSession } from "../types";
import type { SandboxCandidate } from "../failover";
import { classifyRun, CONFIDENTIAL_PROVIDERS_HINT, mayRun, type DataClass } from "../dataClass";
import { parseForgeJson, type ForgeTestSummary } from "./parse";
import { buildHarness, FOUNDRY_TEMPLATE_IDS, type FoundryTemplateId } from "./templates";
import { FORGE_STD_REF, FOUNDRY_VERSION, forgeStdUrl, projectFiles } from "./project";

export const FoundryRunInput = z.object({
  chainId: z.string().min(1),
  /** Block to fork at. Omit for latest. Ignored by tx_replay (forks at the tx). */
  forkBlock: z.string().regex(/^\d{1,12}$/, "forkBlock must be a block number").optional(),
  template: z.enum(FOUNDRY_TEMPLATE_IDS),
  params: z.record(z.unknown()).default({}),
  source: z.string().max(64_000).optional(),
  providerId: z.string().optional(),
  moduleId: z.enum(["watchtower", "investigator"]).default("watchtower"),
  hypothesisId: z.string().max(120).optional(),
  /**
   * "confidential" keeps the run off sandboxes that can't block outbound traffic. Custom
   * source and Investigator runs are always confidential; "public" can't lower that.
   */
  dataClass: z.enum(["public", "confidential"]).optional(),
  authorized: z.literal(true, { errorMap: () => ({ message: "Confirm you are authorized to test this contract on a fork." }) }),
});
export type FoundryRunInput = z.infer<typeof FoundryRunInput>;

export type FoundryOutcome = "vulnerable" | "not_reproduced" | "replayed" | "inconclusive" | "error";

export interface FoundryRunResult {
  ok: boolean;
  runId: string;
  outcome: FoundryOutcome;
  template: FoundryTemplateId;
  chainId: string;
  forkBlock: string | null;
  target: string | null;
  provider: { id: string; name: string; source: "connector" | "env"; sandboxId: string | null };
  isolation: {
    egressEnforcement: EgressEnforcement;
    setupEgress: string;
    runEgress: string;
    rpcMode: "relay" | "direct" | null;
    /** public | confidential, and why (see dataClass.ts). */
    dataClass: DataClass;
    dataClassReason: string;
    /** Egress isn't enforced by the provider, but the operator attests the host firewall (SANDBOX_EGRESS_ATTESTED). */
    egressAttested?: boolean;
  };
  forgeVersion: string | null;
  tests: ForgeTestSummary[];
  compileOutput: string | null;
  stderrTail: string | null;
  timings: { setupMs: number; testMs: number; totalMs: number };
  evidenceHash: string | null;
  notes: string[];
  disclaimer: string;
  error?: string;
}

export const FOUNDRY_DISCLAIMER =
  "Sandboxed fork run — nothing was broadcast. A passing PoC shows the condition holds on a fork at this block; confirm with a qualified reviewer before acting.";

const SANDBOX_TTL_MS = 12 * 60_000;
const SETUP_TIMEOUT_MS = 5 * 60_000;
const TEST_TIMEOUT_MS = 4 * 60_000;

function decideOutcome(template: FoundryTemplateId, tests: ForgeTestSummary[] | null, exit: number, timedOut: boolean): FoundryOutcome {
  if (timedOut) return "inconclusive";
  if (!tests) return "error";
  if (tests.length === 0) return "inconclusive";
  const passed = tests.some((t) => t.status === "Success");
  if (template === "tx_replay") return passed ? "replayed" : "inconclusive";
  if (passed) return "vulnerable";
  return exit === 0 ? "inconclusive" : "not_reproduced";
}

function evidenceHash(parts: unknown): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

export async function runFoundryHarness(
  input: FoundryRunInput,
  sandbox: { provider: SandboxProvider; source: "connector" | "env"; fallbacks?: Pick<SandboxCandidate, "provider" | "source">[] },
  ctx: { userId?: string | null; orgId?: string | null } = {},
): Promise<FoundryRunResult> {
  const started = Date.now();
  const runId = randomUUID();
  const notes: string[] = [];
  const cls = classifyRun(input);
  const base: FoundryRunResult = {
    ok: false,
    runId,
    outcome: "error",
    template: input.template,
    chainId: input.chainId,
    forkBlock: input.template === "tx_replay" ? null : input.forkBlock ?? null,
    target: null,
    provider: { id: sandbox.provider.id, name: sandbox.provider.name, source: sandbox.source, sandboxId: null },
    isolation: {
      egressEnforcement: sandbox.provider.egressEnforcement,
      setupEgress: "",
      runEgress: "",
      rpcMode: null,
      dataClass: cls.dataClass,
      dataClassReason: cls.reason,
    },
    forgeVersion: null,
    tests: [],
    compileOutput: null,
    stderrTail: null,
    timings: { setupMs: 0, testMs: 0, totalMs: 0 },
    evidenceHash: null,
    notes,
    disclaimer: FOUNDRY_DISCLAIMER,
  };
  const fail = (error: string): FoundryRunResult => {
    base.error = error;
    base.outcome = "error";
    base.timings.totalMs = Date.now() - started;
    return { ...base };
  };

  const chain = CHAINS_BY_ID[input.chainId];
  if (!chain || chain.ecosystem !== "evm") return fail("Foundry sandbox runs are EVM-only.");

  let harness;
  try {
    harness = buildHarness(input.template, input.params, input.source);
  } catch (e: any) {
    return fail(e?.issues?.map((i: any) => i.message).join("; ") || e?.message || "Invalid harness parameters.");
  }
  base.target = harness.target ?? null;

  const rpc = resolveRpcAccess(input.chainId, runId);
  if ("error" in rpc) return fail(rpc.error);
  base.isolation.rpcMode = rpc.mode;
  notes.push(...rpc.notes);

  // Setup needs the toolchain hosts. Static providers must also allow the RPC host now.
  const FORGE_STD_URL = forgeStdUrl();
  const toolchainHosts = [...TOOLCHAIN_DOMAINS, FORGE_STD_URL ? hostOf(FORGE_STD_URL) : undefined];
  const setupEgressFor = (p: SandboxProvider): EgressPolicy =>
    p.egressEnforcement === "static" ? allowlist(...toolchainHosts, rpc.egressHost) : allowlist(...toolchainHosts);
  let setupEgress: EgressPolicy = setupEgressFor(sandbox.provider);
  const runEgress: EgressPolicy = allowlist(rpc.egressHost);

  let session: SandboxSession | null = null;
  try {
    // Primary first, then failover candidates (resolveSandbox already filtered them by SANDBOX_FAILOVER).
    const candidates = [{ provider: sandbox.provider, source: sandbox.source }, ...(sandbox.fallbacks || [])];
    const attempts: string[] = [];
    for (const cand of candidates) {
      // Confidential data never goes to a sandbox that can't block outbound traffic (fail closed).
      if (!cand.provider.egressDecidedAtCreate && !mayRun(cls.dataClass, cand.provider.id, cand.provider.egressEnforcement).ok) {
        attempts.push(`${cand.provider.name}: skipped — this run is confidential (${cls.reason}) and it can't block outbound traffic`);
        continue;
      }
      // A provider that can't restrict outbound traffic must never receive a direct (possibly keyed) RPC URL:
      // untrusted code could send it anywhere. Only the read-only relay, unless the operator opts in.
      const directRpcRefused = (egress: SandboxProvider["egressEnforcement"]) =>
        (cand.provider.requiresRelay || egress === "none") && rpc.mode !== "relay" && process.env.SANDBOX_ALLOW_DIRECT_RPC !== "1";
      const directRpcMessage = `${cand.provider.name}: skipped — it can't restrict outbound traffic, so it only runs with the read-only RPC relay (set APP_URL to a public https URL or SANDBOX_RELAY_BASE_URL; or SANDBOX_ALLOW_DIRECT_RPC=1 if SANDBOX_RPC_URL_${input.chainId} has no key)`;
      if (!cand.provider.egressDecidedAtCreate && directRpcRefused(cand.provider.egressEnforcement)) {
        attempts.push(directRpcMessage);
        continue;
      }
      const egress = setupEgressFor(cand.provider);
      try {
        const created = await cand.provider.create({
          timeoutMs: SANDBOX_TTL_MS,
          vcpus: 2,
          egress,
          labels: { app: "chainrivals", run: runId, template: input.template },
          env: { CR_FOUNDRY_VERSION: FOUNDRY_VERSION, CR_FORGE_STD_REF: FORGE_STD_REF },
          // Investigator evidence runs get a fresh sandbox: no warm pool, so nothing an earlier run left behind can touch them.
          poolKey: input.moduleId === "investigator" ? undefined : ctx.orgId || ctx.userId || undefined,
        });
        // Some providers (the Runner) only know their egress control once the sandbox exists.
        if (directRpcRefused(created.egressEnforcement)) {
          await created.destroy().catch(() => undefined);
          attempts.push(directRpcMessage);
          continue;
        }
        const allowed = mayRun(cls.dataClass, created.providerId, created.egressEnforcement);
        if (!allowed.ok) {
          await created.destroy().catch(() => undefined);
          attempts.push(`${cand.provider.name}: skipped — this run is confidential (${cls.reason}) and the sandbox reported unenforced egress`);
          continue;
        }
        base.isolation.egressAttested = allowed.attested || undefined;
        session = created;
        setupEgress = egress;
        base.provider = { id: cand.provider.id, name: cand.provider.name, source: cand.source, sandboxId: null };
        break;
      } catch (e: any) {
        attempts.push(`${cand.provider.name}: ${e?.message || "could not start a sandbox"}`);
      }
    }
    if (!session) {
      const hint = cls.dataClass === "confidential" ? ` Confidential runs need a sandbox that blocks outbound traffic: ${CONFIDENTIAL_PROVIDERS_HINT}` : "";
      return fail(`No sandbox could be started. ${attempts.join(" · ")}.${hint}`);
    }
    if (cls.dataClass === "confidential") notes.push(`Data: confidential (${cls.reason}), so it ran only on a sandbox that blocks outbound traffic.`);
    if (attempts.length) notes.push(`Failover: ${attempts.join(" · ")} → ran on ${base.provider.name}.`);
    if (input.moduleId === "investigator" && session.providerId.startsWith("locci")) notes.push("Fresh sandbox: Investigator runs never reuse a warm pooled machine.");
    if (session.reused) notes.push(`Warm sandbox: reused this account's pooled ${base.provider.name} machine (toolchain cached); this run used its own directory, deleted afterwards.`);
    base.provider.sandboxId = session.id;
    base.isolation.egressEnforcement = session.egressEnforcement;
    base.isolation.setupEgress = session.egressEnforcement === "none" ? "unenforced" : describeEgress(setupEgress);

    await session.writeFiles(projectFiles(harness.source));

    const setupStart = Date.now();
    const setup = await session.exec("bash .cr/setup.sh", {
      timeoutMs: SETUP_TIMEOUT_MS,
      env: {
        CR_FOUNDRY_VERSION: FOUNDRY_VERSION,
        CR_FORGE_STD_REF: FORGE_STD_REF,
        ...(FORGE_STD_URL ? { CR_FORGE_STD_URL: FORGE_STD_URL } : {}),
        // Pooled machines keep forge-std between runs.
        ...(session.cacheDir ? { FORGE_STD_DIR: `${session.cacheDir}/forge-std-${FORGE_STD_REF.replace(/[^A-Za-z0-9._-]/g, "_")}` } : {}),
      },
    });
    base.timings.setupMs = Date.now() - setupStart;
    base.forgeVersion = (setup.stdout.match(/forge Version: [^\n]+|forge \d[^\n]*/) || [null])[0];
    if (setup.exitCode !== 0) {
      base.compileOutput = `${setup.stdout}\n${setup.stderr}`.trim().slice(-12_000);
      return fail(setup.timedOut ? "Toolchain setup timed out." : "Toolchain setup or compilation failed — see compile output.");
    }
    const compileTail = setup.stdout.split("\n").slice(1).join("\n").trim();
    base.compileOutput = compileTail ? compileTail.slice(-6_000) : null;

    // Lock egress down before any untrusted code executes.
    if (session.egressEnforcement === "dynamic" && session.setEgress) {
      await session.setEgress(runEgress);
      base.isolation.runEgress = describeEgress(runEgress);
    } else if (session.egressEnforcement === "static") {
      base.isolation.runEgress = describeEgress(setupEgress);
      notes.push("Egress: provider fixes the allowlist at creation, so toolchain hosts stay reachable during the test run.");
    } else if (base.isolation.egressAttested) {
      base.isolation.runEgress = "operator-attested (host firewall)";
      notes.push(
        `Egress: ${base.provider.name} doesn't enforce egress itself; the operator attests the host firewall blocks outbound traffic (SANDBOX_EGRESS_ATTESTED).`,
      );
    } else {
      base.isolation.runEgress = "unenforced";
      notes.push(
        session.egressNote ||
          "Egress: this runner cannot restrict outbound traffic; isolation relies on its deployment (enable RUNNER_EGRESS_MODE=iptables with NET_ADMIN to enforce).",
      );
    }

    const testStart = Date.now();
    const run = await session.exec("bash .cr/run.sh", {
      timeoutMs: TEST_TIMEOUT_MS,
      env: {
        CR_FORK_URL: rpc.forkUrl,
        CR_CLI_FORK: harness.cliFork ? "1" : "",
        CR_FORK_BLOCK: harness.cliFork && input.forkBlock ? input.forkBlock : "",
      },
    });
    base.timings.testMs = Date.now() - testStart;

    const [resultJson, stderrLog, exitFile] = await Promise.all([
      session.exec("cat .cr/result.json 2>/dev/null || true", { timeoutMs: 60_000 }),
      session.exec("tail -c 20000 .cr/stderr.log 2>/dev/null || true", { timeoutMs: 60_000 }),
      session.exec("cat .cr/exit 2>/dev/null || echo 1", { timeoutMs: 30_000 }),
    ]);
    const forgeExit = Number.parseInt(exitFile.stdout.trim(), 10);
    const tests = parseForgeJson(resultJson.stdout);
    base.tests = tests || [];
    base.stderrTail = stderrLog.stdout.trim() ? stderrLog.stdout.trim() : null;
    base.outcome = decideOutcome(input.template, tests, Number.isFinite(forgeExit) ? forgeExit : 1, Boolean(run.timedOut));
    base.ok = base.outcome !== "error";
    if (!tests) base.error = run.timedOut ? "Test run timed out." : "forge test did not produce results — see stderr.";
    if (base.outcome === "vulnerable" && input.template !== "custom") {
      notes.push("Interpretation: the exploit condition held on the fork. Verify the function is meant to be restricted / that value movement is not intended behaviour.");
    }
    if (input.chainId === "5042" || input.chainId === "5042002") {
      notes.push("Arc: generic forks run Ethereum semantics and miss Arc's USDC blocklist and PREVRANDAO=0 rules.");
    }

    base.evidenceHash = evidenceHash({
      v: 1,
      runId,
      chainId: input.chainId,
      forkBlock: base.forkBlock,
      template: input.template,
      params: input.params,
      harness: createHash("sha256").update(harness.source).digest("hex"),
      forge: base.forgeVersion,
      forgeStd: FORGE_STD_REF,
      tests: base.tests.map((t) => ({ c: t.contract, n: t.name, s: t.status, r: t.reason, g: t.gasUsed, l: t.logs })),
    });
    base.timings.totalMs = Date.now() - started;
    return { ...base };
  } catch (e: any) {
    return fail(e?.message || "Sandbox run failed.");
  } finally {
    if (session) await session.destroy().catch(() => undefined);
    await persistRun(base, input, ctx).catch(() => undefined);
  }
}

async function persistRun(result: FoundryRunResult, input: FoundryRunInput, ctx: { userId?: string | null; orgId?: string | null }) {
  const admin = getSupabaseAdmin();
  if (!admin || !ctx.userId) return;
  await admin.from("sandbox_runs").insert({
    id: result.runId,
    user_id: ctx.userId,
    org_id: ctx.orgId ?? null,
    module_id: input.moduleId,
    provider_id: result.provider.id,
    template: input.template,
    chain_id: input.chainId,
    fork_block: result.forkBlock,
    target: result.target,
    hypothesis_id: input.hypothesisId ?? null,
    outcome: result.outcome,
    evidence_hash: result.evidenceHash,
    request: { template: input.template, params: input.params, source: input.source ?? null, forkBlock: input.forkBlock ?? null },
    result,
  });
}
