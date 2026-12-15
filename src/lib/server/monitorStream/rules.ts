import { toEventSelector } from "viem";

/**
 * Detection rules for monitored contracts, applied to raw EVM logs. Two kinds of log reach us:
 *  - logs the contract itself emits (ownership, upgrades, admin and role changes, pause);
 *  - token Transfer / Approval logs where the contract is the sender or owner (funds leaving).
 * Rules are deliberately simple and explainable: each alert says which event fired and why.
 */

export const TOPICS = {
  Transfer: toEventSelector("Transfer(address,address,uint256)"),
  Approval: toEventSelector("Approval(address,address,uint256)"),
  OwnershipTransferred: toEventSelector("OwnershipTransferred(address,address)"),
  OwnershipTransferStarted: toEventSelector("OwnershipTransferStarted(address,address)"),
  Upgraded: toEventSelector("Upgraded(address)"),
  AdminChanged: toEventSelector("AdminChanged(address,address)"),
  BeaconUpgraded: toEventSelector("BeaconUpgraded(address)"),
  Paused: toEventSelector("Paused(address)"),
  Unpaused: toEventSelector("Unpaused(address)"),
  RoleGranted: toEventSelector("RoleGranted(bytes32,address,address)"),
  RoleRevoked: toEventSelector("RoleRevoked(bytes32,address,address)"),
} as const;

export interface RawLog {
  address: string;
  topics: string[];
  data: string;
  blockNumber: string | number;
  transactionHash: string;
  logIndex: string | number;
  removed?: boolean;
}

export interface MonitorAlert {
  alertId: string;
  severity: "critical" | "high" | "medium" | "low" | "info";
  type: string;
  message: string;
  txHash: string;
  blockNumber: number;
}

const MAX_UINT = BigInt("0x" + "f".repeat(64));
const HALF_MAX = MAX_UINT / BigInt(2);
const ZERO = "0x0000000000000000000000000000000000000000";

export const pad32 = (address: string) => `0x${address.toLowerCase().replace(/^0x/, "").padStart(64, "0")}`;
const topicAddr = (t?: string) => (t ? `0x${t.slice(-40)}`.toLowerCase() : "");
const num = (v: string | number) => (typeof v === "number" ? v : Number.parseInt(v, 16));
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

function word(data: string, i = 0): bigint {
  const hex = data.replace(/^0x/, "").slice(i * 64, i * 64 + 64);
  return hex ? BigInt(`0x${hex}`) : BigInt(0);
}

/** One alert per qualifying log, or null. `monitor` is the watched contract address. */
export function alertForLog(log: RawLog, monitor: string): MonitorAlert | null {
  if (log.removed) return null;
  const m = monitor.toLowerCase();
  const t0 = (log.topics[0] || "").toLowerCase();
  const emitter = log.address.toLowerCase();
  const base = { txHash: log.transactionHash, blockNumber: num(log.blockNumber) };
  const id = (type: string) => `${log.transactionHash}:${num(log.logIndex)}:${type}`;

  if (emitter === m) {
    if (t0 === TOPICS.OwnershipTransferred) {
      const to = topicAddr(log.topics[2]);
      return { ...base, alertId: id("ownership"), type: "ownership_transferred", severity: to === ZERO ? "high" : "critical", message: `Ownership transferred from ${short(topicAddr(log.topics[1]))} to ${to === ZERO ? "nobody (renounced)" : short(to)}.` };
    }
    if (t0 === TOPICS.OwnershipTransferStarted) return { ...base, alertId: id("ownership_start"), type: "ownership_transfer_started", severity: "high", message: `Ownership transfer to ${short(topicAddr(log.topics[2]))} started.` };
    if (t0 === TOPICS.Upgraded) return { ...base, alertId: id("upgraded"), type: "proxy_upgraded", severity: "critical", message: `Implementation upgraded to ${short(topicAddr(log.topics[1]))}.` };
    if (t0 === TOPICS.BeaconUpgraded) return { ...base, alertId: id("beacon"), type: "beacon_upgraded", severity: "critical", message: `Beacon upgraded to ${short(topicAddr(log.topics[1]))}.` };
    if (t0 === TOPICS.AdminChanged) {
      const next = `0x${log.data.replace(/^0x/, "").slice(64 + 24, 128)}`;
      return { ...base, alertId: id("admin"), type: "admin_changed", severity: "critical", message: `Proxy admin changed to ${short(next)}.` };
    }
    if (t0 === TOPICS.Paused) return { ...base, alertId: id("paused"), type: "paused", severity: "high", message: "Contract paused." };
    if (t0 === TOPICS.Unpaused) return { ...base, alertId: id("unpaused"), type: "unpaused", severity: "medium", message: "Contract unpaused." };
    if (t0 === TOPICS.RoleGranted) return { ...base, alertId: id("role"), type: "role_granted", severity: "high", message: `Role ${log.topics[1]?.slice(0, 10)}… granted to ${short(topicAddr(log.topics[2]))} by ${short(topicAddr(log.topics[3]))}.` };
    if (t0 === TOPICS.RoleRevoked) return { ...base, alertId: id("role_revoked"), type: "role_revoked", severity: "medium", message: `Role ${log.topics[1]?.slice(0, 10)}… revoked from ${short(topicAddr(log.topics[2]))}.` };
  }

  // Funds leaving the contract (ERC-20 / ERC-721 Transfer with from = monitor).
  if (t0 === TOPICS.Transfer && topicAddr(log.topics[1]) === m) {
    const to = topicAddr(log.topics[2]);
    return { ...base, alertId: id("outflow"), type: "token_outflow", severity: "info", message: `Token ${short(emitter)} sent from the contract to ${short(to)}${log.topics.length === 3 ? ` (raw amount ${word(log.data).toString()})` : ""}.` };
  }
  // The contract approving a spender for an unlimited amount.
  if (t0 === TOPICS.Approval && topicAddr(log.topics[1]) === m && log.topics.length === 3) {
    const amount = word(log.data);
    if (amount === MAX_UINT || amount > HALF_MAX) {
      return { ...base, alertId: id("approval"), type: "unlimited_approval", severity: "high", message: `Contract approved ${short(topicAddr(log.topics[2]))} to spend unlimited ${short(emitter)}.` };
    }
  }
  return null;
}

/**
 * Burst detection: many outflows from one contract in one transaction, or in a short window,
 * is the shape of a drain. Returns extra alerts on top of the per-log ones.
 */
export function burstAlerts(alerts: MonitorAlert[], opts: { perTx?: number; perWindow?: number; windowBlocks?: number } = {}): MonitorAlert[] {
  const perTx = opts.perTx ?? 4;
  const perWindow = opts.perWindow ?? 10;
  const windowBlocks = opts.windowBlocks ?? 10;
  const outflows = alerts.filter((a) => a.type === "token_outflow");
  const out: MonitorAlert[] = [];
  const byTx = new Map<string, MonitorAlert[]>();
  for (const a of outflows) byTx.set(a.txHash, [...(byTx.get(a.txHash) || []), a]);
  for (const [tx, list] of byTx) {
    if (list.length >= perTx) {
      out.push({ alertId: `${tx}:burst_tx`, type: "possible_drain", severity: "critical", txHash: tx, blockNumber: list[0].blockNumber, message: `${list.length} token transfers out of the contract in one transaction: possible drain.` });
    }
  }
  const sorted = [...outflows].sort((a, b) => a.blockNumber - b.blockNumber);
  for (let i = 0, j = 0; j < sorted.length; j++) {
    while (sorted[j].blockNumber - sorted[i].blockNumber > windowBlocks) i++;
    if (j - i + 1 >= perWindow) {
      const first = sorted[i];
      out.push({ alertId: `${first.txHash}:burst_window`, type: "possible_drain", severity: "critical", txHash: sorted[j].txHash, blockNumber: sorted[j].blockNumber, message: `${j - i + 1} token transfers out of the contract within ${windowBlocks} blocks: possible drain.` });
      break;
    }
  }
  return out;
}

/** Which monitored addresses a log concerns (emitter, or sender/owner of a Transfer/Approval). */
export function monitorsForLog(log: RawLog, addresses: Set<string>): string[] {
  const hits = new Set<string>();
  const emitter = log.address.toLowerCase();
  if (addresses.has(emitter)) hits.add(emitter);
  const t0 = (log.topics[0] || "").toLowerCase();
  if (t0 === TOPICS.Transfer || t0 === TOPICS.Approval) {
    const from = topicAddr(log.topics[1]);
    if (addresses.has(from)) hits.add(from);
  }
  return [...hits];
}

export function evaluateLogs(logs: RawLog[], addresses: string[]): Map<string, MonitorAlert[]> {
  const set = new Set(addresses.map((a) => a.toLowerCase()));
  const per = new Map<string, MonitorAlert[]>();
  for (const log of logs) {
    for (const m of monitorsForLog(log, set)) {
      const alert = alertForLog(log, m);
      if (alert) per.set(m, [...(per.get(m) || []), alert]);
    }
  }
  for (const [m, list] of per) per.set(m, [...list, ...burstAlerts(list)]);
  return per;
}

/** Filters to subscribe or poll with, for a set of monitored addresses. */
export function logFilters(addresses: string[]) {
  const lower = [...new Set(addresses.map((a) => a.toLowerCase()))];
  return [
    { address: lower },
    { topics: [[TOPICS.Transfer, TOPICS.Approval], lower.map(pad32)] },
  ];
}
