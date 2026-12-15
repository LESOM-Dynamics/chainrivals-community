import { describe, expect, it } from "vitest";
import { TOPICS, alertForLog, burstAlerts, evaluateLogs, logFilters, pad32, type RawLog } from "./rules";

const VAULT = "0x1111111111111111111111111111111111111111";
const TOKEN = "0x2222222222222222222222222222222222222222";
const EVIL = "0x3333333333333333333333333333333333333333";
const amt = (n: bigint) => `0x${n.toString(16).padStart(64, "0")}`;
let i = 0;
const log = (p: Partial<RawLog>): RawLog => ({ address: VAULT, topics: [], data: "0x", blockNumber: "0x10", transactionHash: `0x${"a".repeat(63)}${(i++ % 10).toString()}`, logIndex: `0x${(i).toString(16)}`, ...p });

describe("monitor rules", () => {
  it("flags ownership transfers, upgrades and admin changes as critical", () => {
    expect(alertForLog(log({ topics: [TOPICS.OwnershipTransferred, pad32(VAULT), pad32(EVIL)] }), VAULT)).toMatchObject({ type: "ownership_transferred", severity: "critical" });
    expect(alertForLog(log({ topics: [TOPICS.Upgraded, pad32(EVIL)] }), VAULT)).toMatchObject({ type: "proxy_upgraded", severity: "critical" });
    expect(alertForLog(log({ topics: [TOPICS.AdminChanged], data: `0x${pad32(VAULT).slice(2)}${pad32(EVIL).slice(2)}` }), VAULT)?.message).toContain("0x3333");
    expect(alertForLog(log({ topics: [TOPICS.Paused], data: pad32(EVIL) }), VAULT)).toMatchObject({ type: "paused" });
  });

  it("sees tokens leaving the contract and unlimited approvals by it, not unrelated logs", () => {
    expect(alertForLog(log({ address: TOKEN, topics: [TOPICS.Transfer, pad32(VAULT), pad32(EVIL)], data: amt(BigInt(5)) }), VAULT)).toMatchObject({ type: "token_outflow", severity: "info" });
    expect(alertForLog(log({ address: TOKEN, topics: [TOPICS.Transfer, pad32(EVIL), pad32(VAULT)], data: amt(BigInt(5)) }), VAULT)).toBeNull();
    expect(alertForLog(log({ address: TOKEN, topics: [TOPICS.Approval, pad32(VAULT), pad32(EVIL)], data: `0x${"f".repeat(64)}` }), VAULT)).toMatchObject({ type: "unlimited_approval", severity: "high" });
    expect(alertForLog(log({ address: TOKEN, topics: [TOPICS.Approval, pad32(VAULT), pad32(EVIL)], data: amt(BigInt(100)) }), VAULT)).toBeNull();
    expect(alertForLog(log({ topics: [TOPICS.Upgraded, pad32(EVIL)], removed: true }), VAULT)).toBeNull();
  });

  it("raises a drain alert for many outflows in one transaction", () => {
    const tx = `0x${"b".repeat(64)}`;
    const logs = Array.from({ length: 5 }, (_, k) => log({ address: TOKEN, transactionHash: tx, logIndex: k, topics: [TOPICS.Transfer, pad32(VAULT), pad32(EVIL)], data: amt(BigInt(1)) }));
    const per = evaluateLogs(logs, [VAULT.toUpperCase().replace("0X", "0x")]);
    const alerts = per.get(VAULT)!;
    expect(alerts.filter((a) => a.type === "possible_drain")).toHaveLength(1);
    expect(burstAlerts(alerts.slice(0, 3))).toHaveLength(0);
  });

  it("builds subscribe filters for emitted events and outgoing transfers", () => {
    const f = logFilters([VAULT, VAULT.toUpperCase().replace("0X", "0x")]);
    expect(f[0]).toEqual({ address: [VAULT] });
    expect(f[1].topics![1]).toEqual([pad32(VAULT)]);
  });
});
