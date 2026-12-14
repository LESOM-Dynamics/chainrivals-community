import { describe, expect, it } from "vitest";
import { ATTACKER_ADDRESS, buildHarness, checkCustomSource } from "./templates";
import { parseForgeJson } from "./parse";

const TARGET = "0x00000000219ab540356cBB839Cbe05303d7705Fa";

describe("foundry templates", () => {
  it("derives forge-std makeAddr('attacker')", () => {
    // Known value of forge-std makeAddr("attacker").
    expect(ATTACKER_ADDRESS).toBe("0x9dF0C6b0066D5317aA5b38B36850548DaCCa6B4e");
  });

  it("encodes calldata server-side and substitutes ATTACKER", () => {
    const h = buildHarness("unprotected_call", { target: TARGET, signature: "transferOwnership(address)", args: ["ATTACKER"] });
    expect(h.cliFork).toBe(true);
    expect(h.source).toContain(`address constant TARGET = ${TARGET};`);
    expect(h.source).toContain(`hex"f2fde38b000000000000000000000000${ATTACKER_ADDRESS.slice(2).toLowerCase()}"`);
  });

  it("rejects bad signatures, arg counts and injection attempts", () => {
    expect(() => buildHarness("unprotected_call", { target: TARGET, signature: "x(); evil" })).toThrow();
    expect(() => buildHarness("unprotected_call", { target: TARGET, signature: "f(uint256)", args: [] })).toThrow(/Missing argument/);
    expect(() => buildHarness("unprotected_call", { target: "0x123", signature: "f()" })).toThrow();
    expect(() => buildHarness("value_extraction", { target: TARGET, signature: "f()", value: "1;" })).toThrow();
  });

  it("builds a tx replay that forks at the transaction", () => {
    const h = buildHarness("tx_replay", { txHash: `0x${"ab".repeat(32)}`, watch: [TARGET] });
    expect(h.cliFork).toBe(false);
    expect(h.source).toContain("vm.createSelectFork(vm.envString(\"CR_FORK_URL\"), TX)");
    expect(h.source).toContain("vm.transact(TX)");
  });

  it("gates custom sources", () => {
    const ok = 'import "forge-std/Test.sol"; contract HarnessTest is Test { function test_x() public {} }';
    expect(checkCustomSource(ok)).toBeNull();
    expect(checkCustomSource("contract A {}")).toMatch(/extends forge-std Test/);
    expect(checkCustomSource(ok.replace("{}", "{ vm.ffi(new string[](0)); }"))).toMatch(/not allowed/);
    expect(checkCustomSource(ok.replace("{}", '{ vm.readFile("/etc/passwd"); }'))).toMatch(/not allowed/);
    expect(checkCustomSource(`import "./x.sol"; ${ok}`)).toMatch(/Only forge-std/);
  });
});

describe("forge json parsing", () => {
  it("summarizes results, logs and traces (skipping cheatcode calls)", () => {
    const json = JSON.stringify({
      "test/Harness.t.sol:HarnessTest": {
        duration: "1ms",
        test_results: {
          "test_exploit()": {
            status: "Success",
            reason: null,
            decoded_logs: ["returndata: 0x"],
            kind: { Unit: { gas: 1234 } },
            traces: [
              ["Deployment", { arena: [] }],
              ["Execution", { arena: [
                { trace: { depth: 0, kind: "CALL", address: "0xabc", data: "0xf2fde38b0000", success: true, gas_used: 50, value: "0x0" } },
                { trace: { depth: 1, kind: "CALL", address: "0x7109709ecfa91a80626ff3989d68f67f5b1dd12d", data: "0x", success: true } },
              ] }],
            ],
          },
        },
      },
    });
    const parsed = parseForgeJson(json)!;
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({ name: "test_exploit()", status: "Success", gasUsed: 1234, logs: ["returndata: 0x"] });
    expect(parsed[0].trace).toEqual(["CALL 0xabc::0xf2fde38b → ok gas=50"]);
    expect(parseForgeJson("Error: compilation failed")).toBeNull();
  });
});

describe("replay deltas", () => {
  it("parses native and token deltas per address and drops zeros", async () => {
    const { parseReplayDeltas } = await import("./parse");
    expect(
      parseReplayDeltas([
        "fork_block: 12",
        "address: 0xAAA",
        "native_delta_wei: -5",
        "token: 0xabc1",
        "token_delta: 0",
        "address: 0xBBB",
        "native_delta_wei: 0",
        "token: 0xabc1",
        "token_delta: 7",
      ]),
    ).toEqual([
      { address: "0xAAA", asset: "native", delta: "-5" },
      { address: "0xBBB", asset: "0xabc1", delta: "7" },
    ]);
  });

  it("tx_replay measures tokens for every watched address", async () => {
    const { buildHarness } = await import("./templates");
    const h = buildHarness("tx_replay", { txHash: `0x${"ab".repeat(32)}`, watch: [TARGET], tokens: ["0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48"] });
    expect(h.source).toContain("list[0] = 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48;");
    expect(h.source).toContain('emit log_named_int("token_delta"');
  });
});
