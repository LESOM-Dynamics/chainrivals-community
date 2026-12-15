// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { deflateSync } from "node:zlib";
import { base58, base64 } from "@scure/base";
import { fetchEcosystemProgram, fetchEvmExplorer } from "./programFetch";
import {
  anchorIdlAddress,
  decodeAnchorIdl,
  decodeProgramDataHeader,
  listSolanaOutflows,
  parseGithubRepo,
  summarizeIdl,
} from "./solanaProgram";

const JUPITER = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
const PROGRAM_DATA = "4Ec7ZxZS6Sbdg5UGSLHbAnM7GQHp2eFd4KYWRexAipQT";

function programDataHeader(slot: number, authority: Uint8Array | null): Uint8Array {
  const out = new Uint8Array(45);
  const view = new DataView(out.buffer);
  view.setUint32(0, 3, true);
  view.setBigUint64(4, BigInt(slot), true);
  if (authority) { out[12] = 1; out.set(authority, 13); }
  return out;
}

function idlAccount(idl: unknown): Uint8Array {
  const compressed = deflateSync(Buffer.from(JSON.stringify(idl)));
  const out = new Uint8Array(44 + compressed.length);
  new DataView(out.buffer).setUint32(40, compressed.length, true);
  out.set(compressed, 44);
  return out;
}

const SAMPLE_IDL = {
  address: JUPITER,
  metadata: { name: "vault", version: "0.1.0" },
  instructions: [
    { name: "withdraw", accounts: [{ name: "vault", writable: true, pda: {} }, { name: "authority", signer: true }], args: [{ name: "amount", type: "u64" }] },
    { name: "legacy", accounts: [{ name: "state", isMut: true, isSigner: false }, { name: "pool", accounts: [{ name: "mint", isMut: false, isSigner: false }] }], args: [{ name: "cfg", type: { defined: "Config" } }] },
  ],
  accounts: [{ name: "Vault" }],
  errors: [{ code: 6000, name: "Unauthorized", msg: "nope" }],
};

describe("Solana program evidence", () => {
  it("derives the Anchor IDL account address (verified against mainnet)", () => {
    expect(anchorIdlAddress(JUPITER)).toBe("C88XWfp26heEmDkmfSzeXP7Fd7GQJ2j9dDTUsyiZbUTa");
  });

  it("decodes ProgramData headers and compressed IDL accounts", () => {
    const authority = base58.decode(JUPITER);
    expect(decodeProgramDataHeader(programDataHeader(470226883, authority))).toEqual({ slot: 470226883, upgradeAuthority: JUPITER });
    expect(decodeProgramDataHeader(programDataHeader(1, null))).toEqual({ slot: 1, upgradeAuthority: null });
    expect(decodeAnchorIdl(idlAccount(SAMPLE_IDL))).toEqual(SAMPLE_IDL);
  });

  it("summarizes legacy and 0.30 IDLs with signer/mut flags", () => {
    const text = summarizeIdl(SAMPLE_IDL);
    expect(text).toContain("withdraw(amount: u64) accounts: vault[mut,pda], authority[signer]");
    expect(text).toContain("legacy(cfg: Config) accounts: state[mut], pool.mint");
    expect(text).toContain("6000 Unauthorized");
  });

  it("returns upgrade authority, IDL, verified-build, and linked Rust source", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith("https://verify.osec.io")) {
        return Response.json({
          is_verified: true,
          repo_url: "https://github.com/acme/vault",
          commit: "abcdef1234567890abcdef1234567890abcdef12",
        });
      }
      if (url.includes("api.github.com/repos/acme/vault/git/trees/")) {
        return Response.json({
          tree: [
            { type: "blob", path: "programs/vault/src/lib.rs" },
            { type: "blob", path: "README.md" },
          ],
        });
      }
      if (url.includes("raw.githubusercontent.com/acme/vault/") && url.endsWith("programs/vault/src/lib.rs")) {
        return new Response("use anchor_lang::prelude::*;\n#[program]\npub mod vault {}", { status: 200 });
      }
      const [address, config] = JSON.parse(String(init?.body)).params;
      if (address === JUPITER) {
        return Response.json({ result: { value: { executable: true, owner: "BPFLoaderUpgradeab1e11111111111111111111111", lamports: 1, data: { parsed: { type: "program", info: { programData: PROGRAM_DATA } } } } } });
      }
      if (address === PROGRAM_DATA) {
        expect(config.dataSlice).toEqual({ offset: 0, length: 45 });
        return Response.json({ result: { value: { data: [base64.encode(programDataHeader(42, base58.decode(PROGRAM_DATA))), "base64"] } } });
      }
      return Response.json({ result: { value: { data: [base64.encode(idlAccount(SAMPLE_IDL)), "base64"] } } });
    }));
    const result = await fetchEcosystemProgram({ ecosystem: "solana", op: "getProgram" as any, address: JUPITER, chain: "solana:mainnet" });
    expect(result.ok).toBe(true);
    expect(result.name).toBe("vault (Solana program)");
    expect(result.compiler).toBe("anchor-rust");
    const source = String(result.source);
    expect(source).toContain(`"upgradeAuthority": "${PROGRAM_DATA}"`);
    expect(source).toContain('"isVerified": true');
    expect(source).toContain("withdraw(amount: u64)");
    expect(source).toContain("programs/vault/src/lib.rs");
    expect(source).toContain("#[program]");
    expect(result.unavailableReason).toBeUndefined();
  });

  it("parses GitHub repo URLs and lists Solana outflows from parsed transfers", async () => {
    expect(parseGithubRepo("https://github.com/acme/vault.git")).toEqual({ owner: "acme", repo: "vault" });
    expect(parseGithubRepo("git@github.com:acme/vault.git")).toEqual({ owner: "acme", repo: "vault" });

    const wallet = "DkM2sWqG8v7bqYzq1zqzqzqzqzqzqzqzqzqzqzqzqzq";
    const peer = "HqM2sWqG8v7bqYzq1zqzqzqzqzqzqzqzqzqzqzqzqzq";
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      if (body.method === "getSignaturesForAddress") {
        return Response.json({ result: [{ signature: "sig1", blockTime: 1_700_000_000 }] });
      }
      if (body.method === "getTransaction") {
        return Response.json({
          result: {
            blockTime: 1_700_000_000,
            meta: { err: null, innerInstructions: [] },
            transaction: {
              message: {
                instructions: [
                  {
                    programId: "11111111111111111111111111111111",
                    parsed: { type: "transfer", info: { source: wallet, destination: peer, lamports: 42 } },
                  },
                ],
              },
            },
          },
        });
      }
      return Response.json({ result: null });
    }));

    const outflows = await listSolanaOutflows(wallet, "solana:mainnet", 5);
    expect(outflows).toEqual([
      expect.objectContaining({
        signature: "sig1",
        fromAddress: wallet,
        toAddress: peer,
        asset: "SOL",
        amount: "42",
        kind: "sol_transfer",
      }),
    ]);
  });

  it("reports RPC failures instead of claiming the address is not a program", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("rate limited", { status: 429 })));
    const result = await fetchEcosystemProgram({ ecosystem: "solana", op: "getProgram" as any, address: JUPITER, chain: "solana:mainnet" });
    expect(result.ok).toBe(false);
    expect(String(result.error)).toMatch(/Could not reach Solana RPC/);
  });

  it("classifies programs, wallets, and missing accounts", async () => {
    const reply = (value: unknown) => vi.fn(async () => Response.json({ result: { value } }));
    vi.stubGlobal("fetch", reply({ executable: true }));
    expect((await fetchEcosystemProgram({ ecosystem: "solana", op: "classify", address: JUPITER, chain: "solana:mainnet" })).type).toBe("contract");
    vi.stubGlobal("fetch", reply({ executable: false }));
    expect((await fetchEcosystemProgram({ ecosystem: "solana", op: "classify", address: JUPITER, chain: "solana:mainnet" })).type).toBe("wallet");
    vi.stubGlobal("fetch", reply(null));
    expect((await fetchEcosystemProgram({ ecosystem: "solana", op: "classify", address: JUPITER, chain: "solana:mainnet" })).type).toBe("unknown");
  });
});

describe("NEAR RPC handling", () => {
  it("falls back to the next endpoint when the first is down", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      urls.push(url);
      if (urls.length === 1) return new Response("down", { status: 503 });
      return Response.json({ result: { code_hash: "9xY" } });
    }));
    const result = await fetchEcosystemProgram({ ecosystem: "near", op: "classify", address: "v2.ref-finance.near", chain: "near:mainnet" });
    expect(result.type).toBe("contract");
    expect(urls[0]).not.toBe(urls[1]);
  });

  it("classifies an account without code as a wallet and an unknown account as unknown", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ result: { code_hash: "11111111111111111111111111111111" } })));
    expect((await fetchEcosystemProgram({ ecosystem: "near", op: "classify", address: "alice.near", chain: "near:mainnet" })).type).toBe("wallet");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: { name: "HANDLER_ERROR", cause: { name: "UNKNOWN_ACCOUNT" } } })));
    expect((await fetchEcosystemProgram({ ecosystem: "near", op: "classify", address: "ghost.near", chain: "near:mainnet" })).type).toBe("unknown");
  });
});

const NEUTRON_CONTRACT = "neutron1jj0scx400pswhpjes589aujlqagxgcztw04srynmhf0f6zplzn2qqmhwj7";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchEcosystemProgram", () => {
  it("rejects malformed addresses before calling upstream", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const result = await fetchEcosystemProgram({ ecosystem: "aptos", address: "../../v1/spec", chain: "aptos:mainnet" });
    expect(result.ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns CosmWasm contract info and migration history", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.endsWith("/history")) return Response.json({ entries: [{ operation: "CONTRACT_CODE_HISTORY_OPERATION_TYPE_MIGRATE", code_id: "42", updated: null }] });
      return Response.json({ contract_info: { code_id: "41", creator: "neutron1creator", admin: "neutron1admin", label: "astroport-factory" } });
    }));
    const result = await fetchEcosystemProgram({ ecosystem: "cosmwasm", op: "getContract", address: NEUTRON_CONTRACT, chain: "cosmos:neutron-1" });
    expect(result.ok).toBe(true);
    expect(result.name).toBe("astroport-factory");
    const source = JSON.parse(result.source as string);
    expect(source.migratable).toBe(true);
    expect(source.codeHistory).toHaveLength(1);
  });

  it("reports a missing CosmWasm contract", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("not found", { status: 404 })));
    const result = await fetchEcosystemProgram({ ecosystem: "cosmwasm", op: "getContract", address: NEUTRON_CONTRACT, chain: "cosmos:neutron-1" });
    expect(result.ok).toBe(false);
  });

  it("returns NEAR contract evidence with NEP-330 metadata", async () => {
    const metadata = Buffer.from(JSON.stringify({ version: "1.0.0", link: "https://github.com/ref-finance/ref-contracts" }));
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      const params = JSON.parse(String(init.body)).params;
      if (params.request_type === "view_account") return Response.json({ result: { code_hash: "9xY", storage_usage: 1000, amount: "1", locked: "0" } });
      if (params.request_type === "view_code") return Response.json({ result: { code_base64: "AAAA" } });
      return Response.json({ result: { result: Array.from(metadata) } });
    }));
    const result = await fetchEcosystemProgram({ ecosystem: "near", op: "getContract", address: "v2.ref-finance.near", chain: "near:mainnet" });
    expect(result.ok).toBe(true);
    const source = JSON.parse(result.source as string);
    expect(source.codeHash).toBe("9xY");
    expect(source.sourceMetadata.link).toContain("github.com");
  });

  it("treats a NEAR account without code as not a contract", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ result: { code_hash: "11111111111111111111111111111111" } })));
    const result = await fetchEcosystemProgram({ ecosystem: "near", op: "getContract", address: "alice.near", chain: "near:mainnet" });
    expect(result.ok).toBe(false);
  });
});

describe("EVM explorer routing for Arc", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  function stubFetch(body: unknown) {
    const fetchMock = vi.fn(async (_url: string) => new Response(JSON.stringify(body), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  it("serves Arc Testnet from its keyless Blockscout API and reshapes verified source", async () => {
    vi.stubEnv("ETHERSCAN_API_KEY", "");
    vi.stubEnv("BLOCKSCOUT_API_KEY", "");
    const fetchMock = stubFetch({
      status: "1",
      result: [{
        ContractName: "FiatTokenProxy", FileName: "Proxy.sol", SourceCode: "contract P {}",
        AdditionalSources: [{ Filename: "Lib.sol", SourceCode: "library L {}" }],
        IsProxy: "true", ImplementationAddress: "0xc6ad664ac6679f4ce74e10e91449c93ec1ae3ca6",
      }],
    });
    const { status, data } = await fetchEvmExplorer({ action: "getsourcecode", address: "0x3600000000000000000000000000000000000000", chainid: "5042002" });
    const url = String(fetchMock.mock.calls[0][0]);
    expect(status).toBe(200);
    expect(url.startsWith("https://explorer.testnet.arc.io/api?")).toBe(true);
    expect(url).not.toContain("apikey");
    expect(data.result[0].Proxy).toBe("1");
    expect(data.result[0].Implementation).toBe("0xc6ad664ac6679f4ce74e10e91449c93ec1ae3ca6");
    expect(data.result[0].SourceCode).toBe("// File: Proxy.sol\ncontract P {}\n\n// File: Lib.sol\nlibrary L {}");
  });

  it("uses the Blockscout PRO API for Arc when BLOCKSCOUT_API_KEY is set, else Etherscan V2 for mainnet", async () => {
    vi.stubEnv("ETHERSCAN_API_KEY", "test-key");
    vi.stubEnv("BLOCKSCOUT_API_KEY", "");
    const fetchMock = stubFetch({ status: "1", result: [] });
    await fetchEvmExplorer({ action: "txlist", address: "0x3600000000000000000000000000000000000000", chainid: "5042" });
    expect(String(fetchMock.mock.calls[0][0])).toContain("https://api.etherscan.io/v2/api?");
    expect(String(fetchMock.mock.calls[0][0])).toContain("chainid=5042");

    vi.stubEnv("BLOCKSCOUT_API_KEY", "proapi_test");
    for (const chainid of ["5042", "5042002"]) {
      await fetchEvmExplorer({ action: "txlist", address: "0x3600000000000000000000000000000000000000", chainid });
    }
    for (const [i, chainid] of [[1, "5042"], [2, "5042002"]] as const) {
      const url = new URL(String(fetchMock.mock.calls[i][0]));
      expect(url.origin + url.pathname).toBe("https://api.blockscout.com/v2/api");
      expect(url.searchParams.get("chain_id")).toBe(chainid);
      expect(url.searchParams.get("apikey")).toBe("proapi_test");
    }
  });
});

describe("explorer problems are reported, not swallowed", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  const respond = (body: unknown, status = 200) => vi.fn(async (_url: string) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));

  it("classifies Etherscan's HTTP-200 failures", async () => {
    const { explorerIssue } = await import("./programFetch");
    expect(explorerIssue(200, { status: "0", message: "NOTOK", result: "Invalid API Key (#err2)|1" })?.code).toBe("invalid_key");
    expect(explorerIssue(200, { status: "0", message: "NOTOK", result: "Max calls per sec rate limit reached (5/sec)" })?.code).toBe("rate_limited");
    expect(explorerIssue(200, { status: "0", message: "NOTOK", result: "Free API access is not supported for this chain. Please upgrade your api plan for full chain coverage." })?.code).toBe("chain_unsupported");
    expect(explorerIssue(200, { status: "0", message: "No transactions found", result: [] })).toBeNull();
    expect(explorerIssue(200, { status: "1", message: "OK", result: [] })).toBeNull();
    expect(explorerIssue(503, { error: "Explorer is not configured. Add ETHERSCAN_API_KEY to .env.local." })?.code).toBe("not_configured");
    expect(explorerIssue(502, { error: "Bad gateway" })?.code).toBe("upstream");
  });

  it("asks for transfers up to the latest block (Arbitrum is past block 99,999,999) and sizes pages", async () => {
    vi.stubEnv("ETHERSCAN_API_KEY", "k");
    const fetchMock = respond({ status: "1", message: "OK", result: [] });
    vi.stubGlobal("fetch", fetchMock);
    const r = await fetchEvmExplorer({ action: "txlist", address: "0x3600000000000000000000000000000000000000", chainid: "42161", offset: 50 });
    const url = new URL(String(fetchMock.mock.calls[0][0]));
    expect(url.searchParams.get("endblock")).toBe("latest");
    expect(url.searchParams.get("offset")).toBe("50");
    expect(url.searchParams.get("sort")).toBe("desc");
    expect(r.issue).toBeNull();
  });

  it("returns an issue for a bad key, a non-JSON answer, a missing key and a network failure", async () => {
    vi.stubEnv("ETHERSCAN_API_KEY", "bad");
    vi.stubGlobal("fetch", respond({ status: "0", message: "NOTOK", result: "Invalid API Key (#err2)|1" }));
    let r = await fetchEvmExplorer({ action: "txlist", address: "0x3600000000000000000000000000000000000000", chainid: "1" });
    expect(r.issue).toMatchObject({ code: "invalid_key" });
    expect(r.issue?.hint).toMatch(/etherscan\.io key/);

    vi.stubGlobal("fetch", respond("<html>502 Bad Gateway</html>", 502));
    r = await fetchEvmExplorer({ action: "txlist", address: "0x3600000000000000000000000000000000000000", chainid: "1" });
    expect(r.issue?.code).toBe("upstream");
    expect(r.issue?.message).toMatch(/non-JSON/);

    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    r = await fetchEvmExplorer({ action: "txlist", address: "0x3600000000000000000000000000000000000000", chainid: "1" });
    expect(r.issue?.code).toBe("upstream");
    expect(r.issue?.message).toMatch(/unreachable/);

    vi.stubEnv("ETHERSCAN_API_KEY", "");
    vi.stubEnv("BLOCKSCOUT_API_KEY", "");
    r = await fetchEvmExplorer({ action: "txlist", address: "0x3600000000000000000000000000000000000000", chainid: "1" });
    expect(r.status).toBe(503);
    expect(r.issue?.code).toBe("not_configured");
  });
});
