import { afterEach, describe, expect, it, vi } from "vitest";
import { keystoneAdapter, parseKeystoneRecord, targetsOf } from "./keystone";

const creds = { base_url: "https://keystone.example", api_key: "ks_live_abcd1234_ff", org: "chainrivals" };
const H = "a".repeat(64);

afterEach(() => vi.unstubAllGlobals());

const anchored = (id: string, chain = "stellar") => ({
  id,
  status: "anchored",
  fingerprint: H,
  anchor: { chain, network: "testnet", method: "memo", txid: `tx-${id}`, explorerUrl: `https://x/${id}`, timestamp: "2026-12-15T10:00:00.000Z" },
});

describe("KeyStone connector (KeyStone /v1 records API)", () => {
  it("maps KeyStone record statuses", () => {
    expect(parseKeystoneRecord({ id: "KS-1", status: "pending", anchor: null })).toMatchObject({ id: "KS-1", status: "pending", receipt: null });
    expect(parseKeystoneRecord({ id: "KS-1", status: "submitted", anchor: null }).status).toBe("submitted");
    expect(parseKeystoneRecord(anchored("KS-2"))).toMatchObject({ status: "anchored", receipt: { chain: "stellar", network: "testnet", txHash: "tx-KS-2" } });
    expect(parseKeystoneRecord({ id: "KS-3", status: "revoked" }).status).toBe("failed");
    // "anchored" without a transaction is not proof yet.
    expect(parseKeystoneRecord({ id: "KS-4", status: "anchored", anchor: null }).status).toBe("pending");
  });

  it("records a private fingerprint with bearer auth, the managed org and an idempotent externalRef", async () => {
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe("https://keystone.example/v1/records");
      expect(init.method).toBe("POST");
      const h = init.headers as Record<string, string>;
      expect(h.Authorization).toBe("Bearer ks_live_abcd1234_ff");
      expect(h["X-KeyStone-Org"]).toBe("chainrivals");
      expect(JSON.parse(String(init.body))).toEqual({ fingerprint: H, title: "Ledger head", metadata: { case: "c1" }, visibility: "private", externalRef: "k1" });
      return new Response(JSON.stringify({ id: "KS-AAAA", status: "pending", anchor: null }), { status: 201 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const res = await keystoneAdapter.anchor!({ sha256: H, label: "Ledger head", metadata: { case: "c1" }, idempotencyKey: "k1" }, creds, {});
    expect(res).toMatchObject({ externalId: "KS-AAAA", status: "pending", receipts: [], verifyUrl: "https://keystone.example/v1/records/KS-AAAA/proof" });
  });

  it("anchors once per listed network and is anchored only when all are", async () => {
    const bodies: any[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      if (init.method === "POST") {
        const b = JSON.parse(String(init.body));
        bodies.push(b);
        return new Response(JSON.stringify(b.anchor === "stellar" ? anchored("KS-S") : { id: "KS-B", status: "submitted", anchor: null }), { status: 201 });
      }
      return new Response(JSON.stringify(url.endsWith("KS-S") ? anchored("KS-S") : anchored("KS-B", "bitcoin")), { status: 200 });
    }));
    const c = { ...creds, anchor_targets: "stellar, bitcoin", web_url: "https://ks.example/" };
    expect(targetsOf(c)).toEqual(["stellar", "bitcoin"]);
    const first = await keystoneAdapter.anchor!({ sha256: H, label: "x", metadata: {}, idempotencyKey: "k2" }, c, {});
    expect(bodies.map((b) => [b.anchor, b.externalRef])).toEqual([["stellar", "k2:stellar"], ["bitcoin", "k2:bitcoin"]]);
    expect(first).toMatchObject({ externalId: "KS-S,KS-B", status: "submitted", verifyUrl: "https://ks.example/r/KS-S" });
    const later = await keystoneAdapter.anchorStatus!(first.externalId!, c, {});
    expect(later.status).toBe("anchored");
    expect(later.receipts.map((r) => r.chain)).toEqual(["stellar", "bitcoin"]);
  });

  it("verifies through POST /v1/verify and treats not_found as unknown", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      const { fingerprint } = JSON.parse(String(init.body));
      if (fingerprint === H) return new Response(JSON.stringify({ verdict: "verified", matches: [{ verdict: "verified", record: anchored("KS-V") }] }), { status: 200 });
      return new Response(JSON.stringify({ verdict: "not_found", matches: [] }), { status: 200 });
    }));
    expect(await keystoneAdapter.verifyHash!("b".repeat(64), creds, {})).toBeNull();
    expect(await keystoneAdapter.verifyHash!(H, creds, {})).toMatchObject({ externalId: "KS-V", status: "anchored" });
  });

  it("reports a refused key and a missing scope", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.endsWith("/health")) return new Response(JSON.stringify({ ok: true, adapters: ["stellar-testnet"] }), { status: 200 });
      return new Response(JSON.stringify({ error: "Authentication required" }), { status: 401 });
    }));
    expect(await keystoneAdapter.healthCheck(creds, {})).toMatchObject({ ok: false, message: expect.stringMatching(/refused the API key/) });
    await expect(keystoneAdapter.anchorStatus!("KS-1", creds, {})).rejects.toThrow(/refused the API key/);
    vi.stubGlobal("fetch", vi.fn(async (url: string) =>
      url.endsWith("/health") ? new Response("{}", { status: 200 }) : new Response(JSON.stringify({ error: "Missing permission: records:write" }), { status: 403 })));
    await expect(keystoneAdapter.anchor!({ sha256: H, label: "x", metadata: {}, idempotencyKey: "k" }, creds, {})).rejects.toThrow(/records:write/);
  });

  it("validates the URL and key format", () => {
    expect(keystoneAdapter.validateConfig!({}, { base_url: "http://keystone.example", api_key: "ks_live_x" })).toMatch(/https/);
    expect(keystoneAdapter.validateConfig!({}, { base_url: "https://keystone.example", api_key: "sk_x" })).toMatch(/ks_/);
    expect(keystoneAdapter.validateConfig!({}, { base_url: "https://keystone.example", api_key: "ks_live_x" })).toBeNull();
  });
});
