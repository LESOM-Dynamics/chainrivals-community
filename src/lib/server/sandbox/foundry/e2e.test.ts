/**
 * End-to-end: real forge in a real ChainRivals Runner, forking a real (local) chain
 * through the read-only RPC relay.
 *
 *   anvil --port 8547 --chain-id 1          (deploy contracts, see docs/SANDBOXES.md)
 *   RUNNER_TOKEN=... node runner/server.mjs
 *   CR_SANDBOX_E2E=1 CR_E2E_LEAKY=0x.. CR_E2E_SAFE=0x.. CR_E2E_TX=0x.. CR_E2E_EOA2=0x.. npx vitest run e2e
 */
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { runnerProvider } from "../providers/runner";
import { relayRpc } from "../rpcRelay";
import { runFoundryHarness, type FoundryRunInput } from "./run";

const E2E = process.env.CR_SANDBOX_E2E === "1";
const LEAKY = process.env.CR_E2E_LEAKY || "";
const SAFE = process.env.CR_E2E_SAFE || "";
const TX = process.env.CR_E2E_TX || "";
const EOA2 = process.env.CR_E2E_EOA2 || "";

vi.mock("@/lib/server/supabaseAdmin", () => ({ getSupabaseAdmin: () => null }));

describe.skipIf(!E2E)("sandbox e2e (runner + forge + relay)", () => {
  let relay: Server;
  let relayCalls = 0;
  const provider = runnerProvider({ url: process.env.CR_E2E_RUNNER_URL || "http://127.0.0.1:8787", token: process.env.CR_E2E_RUNNER_TOKEN || "e2e-runner-token-0123456789abcdef" });
  const sandbox = { provider, source: "env" as const };
  const base = (over: Partial<FoundryRunInput>): FoundryRunInput =>
    ({ chainId: "1", template: "unprotected_call", params: {}, moduleId: "watchtower", authorized: true, ...over }) as FoundryRunInput;

  beforeAll(async () => {
    vi.stubEnv("SANDBOX_RELAY_SECRET", "e2e-relay-secret-e2e-relay-secret-1234");
    // Custom harnesses are confidential. The test runner is local, so the test machine is the
    // trust boundary; a Runner with RUNNER_EGRESS_MODE=iptables passes without this.
    vi.stubEnv("SANDBOX_EGRESS_ATTESTED", "chainrivals_runner");
    vi.stubEnv("SANDBOX_RPC_URL_1", process.env.CR_E2E_UPSTREAM || "http://127.0.0.1:8547");
    relay = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const token = decodeURIComponent((req.url || "").split("/").pop() || "");
      relayCalls++;
      const out = await relayRpc(token, Buffer.concat(chunks).toString("utf8"));
      res.writeHead(out.status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(out.body));
    });
    await new Promise<void>((r) => relay.listen(8799, "127.0.0.1", () => r()));
    vi.stubEnv("SANDBOX_RELAY_BASE_URL", "http://127.0.0.1:8799");
  });
  afterAll(() => {
    relay?.close();
    vi.unstubAllEnvs();
  });

  it("reproduces an unprotected setOwner through the relay", async () => {
    const before = relayCalls;
    const r = await runFoundryHarness(base({ params: { target: LEAKY, signature: "setOwner(address)", args: ["ATTACKER"] } }), sandbox);
    expect(r.error).toBeUndefined();
    expect(r.isolation.rpcMode).toBe("relay");
    expect(r.outcome).toBe("vulnerable");
    expect(r.tests[0].status).toBe("Success");
    expect(r.evidenceHash).toMatch(/^[0-9a-f]{64}$/);
    expect(relayCalls).toBeGreaterThan(before);
  }, 240_000);

  it("does not reproduce against a protected contract", async () => {
    const r = await runFoundryHarness(base({ params: { target: SAFE, signature: "setOwner(address)", args: ["ATTACKER"] } }), sandbox);
    expect(r.outcome).toBe("not_reproduced");
    expect(r.tests[0].reason).toMatch(/access control held|not owner/);
  }, 240_000);

  it("measures value extraction", async () => {
    const r = await runFoundryHarness(base({ template: "value_extraction", params: { target: LEAKY, signature: "withdrawAll()", args: [] } }), sandbox);
    expect(r.outcome).toBe("vulnerable");
    expect(r.tests[0].logs.join("\n")).toMatch(/native_delta_wei: 3000000000000000000/);
  }, 240_000);

  it("replays a historical exploit transaction", async () => {
    const r = await runFoundryHarness(base({ template: "tx_replay", params: { txHash: TX, watch: [LEAKY, EOA2] } }), sandbox);
    expect(r.outcome).toBe("replayed");
    expect(r.tests[0].logs.join("\n")).toMatch(/native_delta_wei: -5000000000000000000/);
  }, 240_000);

  it("runs custom harnesses and matches forge-std makeAddr", async () => {
    const source = `// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.20;
import "forge-std/Test.sol";
contract HarnessTest is Test {
    function test_attackerAddress() public {
        assertEq(makeAddr("attacker"), 0x9dF0C6b0066D5317aA5b38B36850548DaCCa6B4e);
    }
}`;
    const r = await runFoundryHarness(base({ template: "custom", source }), sandbox);
    expect(r.outcome).toBe("vulnerable");
  }, 240_000);

  it("reports compile errors", async () => {
    const source = `pragma solidity ^0.8.20;\nimport "forge-std/Test.sol";\ncontract HarnessTest is Test { function test_x() public { notDefined(); } }`;
    const r = await runFoundryHarness(base({ template: "custom", source }), sandbox);
    expect(r.outcome).toBe("error");
    expect(r.compileOutput || "").toMatch(/notDefined|Undeclared/);
  }, 240_000);

  it("pins the fork block", async () => {
    // Block 1 = right after LeakyVault deployment, before the drain tx.
    const r = await runFoundryHarness(base({ template: "value_extraction", forkBlock: "1", params: { target: LEAKY, signature: "withdrawAll()", args: [] } }), sandbox);
    expect(r.forkBlock).toBe("1");
    expect(r.tests[0].logs.join("\n")).toMatch(/native_delta_wei: 5000000000000000000/);
  }, 240_000);
});
