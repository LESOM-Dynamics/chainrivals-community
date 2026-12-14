/**
 * Ready-made watcher scripts for ChainRivals Compute. They run on the paired machine with the
 * owner's own RPC endpoint, stored there as a secret (`chainrivals-agent secrets set NAME`), so the
 * keyed URL never reaches ChainRivals. Findings are printed as `::finding::{json}` lines.
 */

export interface AddressWatchInput {
  addresses: string[];
  /** Name of the machine secret holding the RPC URL, e.g. MAINNET_RPC_URL. */
  rpcSecret: string;
  chain?: string;
  /** Blocks to scan each run (covers the interval with margin). */
  blocks?: number;
  /** Native value threshold in ether; smaller transfers are ignored. */
  minEther?: number;
}

const ADDR = /^0x[0-9a-fA-F]{40}$/;
const SECRET = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

/**
 * Node script (the VM has Node 22) that scans the latest blocks for transactions sent from or to
 * the watched addresses and for ERC-20 Transfer events out of them. Stateless: each run scans the
 * last `blocks` blocks; the agent and ChainRivals drop repeats by transaction hash.
 */
export function addressWatchScript(input: AddressWatchInput): string {
  const addresses = [...new Set(input.addresses.map((a) => a.trim().toLowerCase()))].filter((a) => ADDR.test(a)).slice(0, 50);
  if (!addresses.length) throw new Error("Add at least one 0x address to watch.");
  if (!SECRET.test(input.rpcSecret)) throw new Error("RPC secret name must use letters, digits and underscores.");
  const blocks = Math.min(Math.max(Math.floor(input.blocks || 12), 1), 200);
  const minWei = BigInt(Math.round((input.minEther ?? 0) * 1e6)) * BigInt("1000000000000");
  return `// ChainRivals Compute · address watch (generated)
const RPC = process.env[${JSON.stringify(input.rpcSecret)}];
if (!RPC) { console.error("Secret ${input.rpcSecret} is empty"); process.exit(2); }
const WATCH = new Set(${JSON.stringify(addresses)});
const CHAIN = ${JSON.stringify(input.chain || "ethereum")};
const MIN_WEI = ${minWei.toString()}n;
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
let id = 0;
async function rpc(method, params) {
  const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(method + ": " + j.error.message);
  return j.result;
}
const hex = (n) => "0x" + n.toString(16);
const pad = (a) => "0x" + a.slice(2).padStart(64, "0");
const head = Number(BigInt(await rpc("eth_blockNumber", [])));
const from = Math.max(0, head - ${blocks} + 1);
let seen = 0;
for (let b = from; b <= head; b++) {
  const block = await rpc("eth_getBlockByNumber", [hex(b), true]);
  for (const tx of block?.transactions || []) {
    const f = (tx.from || "").toLowerCase(), t = (tx.to || "").toLowerCase();
    if (!WATCH.has(f) && !WATCH.has(t)) continue;
    const value = BigInt(tx.value || "0x0");
    if (value < MIN_WEI && WATCH.has(f) === false) continue;
    seen++;
    const out = WATCH.has(f);
    console.log("::finding::" + JSON.stringify({
      title: (out ? "Outgoing transaction from " : "Incoming transaction to ") + (out ? f : t),
      severity: out ? "high" : "medium",
      chain: CHAIN, address: out ? f : t, txHash: tx.hash, key: tx.hash,
      detail: "block " + b + " · value " + (Number(value) / 1e18) + " ETH · " + (out ? "to " + t : "from " + f),
    }));
  }
}
const logs = await rpc("eth_getLogs", [{ fromBlock: hex(from), toBlock: hex(head), topics: [TRANSFER, [...WATCH].map(pad)] }]).catch(() => []);
for (const l of logs || []) {
  const sender = "0x" + l.topics[1].slice(26);
  seen++;
  console.log("::finding::" + JSON.stringify({
    title: "Token transfer out of " + sender,
    severity: "high", chain: CHAIN, address: sender, txHash: l.transactionHash, key: l.transactionHash + ":" + l.logIndex,
    detail: "token " + l.address + " · to 0x" + (l.topics[2] || "").slice(26) + " · block " + Number(BigInt(l.blockNumber)),
  }));
}
console.log("scanned blocks " + from + "-" + head + ", " + WATCH.size + " addresses, " + seen + " matches");
`;
}

/** The watcher job for an address watch: script file + command + local secret + RPC host egress. */
export function addressWatchJob(input: AddressWatchInput & { name?: string; intervalSeconds?: number }) {
  return {
    kind: "watch" as const,
    name: input.name || `Address watch (${input.addresses.length})`,
    intervalSeconds: Math.max(30, input.intervalSeconds || 60),
    files: [{ path: "watch.mjs", content: addressWatchScript(input) }],
    command: "node watch.mjs",
    secretRefs: [input.rpcSecret],
    // The RPC host is only known on the machine (it's in the secret): the agent opens just that host.
    allowSecretHosts: true,
    egress: { mode: "allowlist" as const, domains: [] as string[] },
    timeoutSeconds: 120,
  };
}
