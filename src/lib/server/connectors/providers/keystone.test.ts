import { afterEach, describe, expect, it, vi } from "vitest";
import { keystoneAdapter, parseKeystoneAnchor } from "./keystone";

const creds = { base_url: "https://keystone.example", api_key: "ks_test", tenant_id: "cr" };
const H = "a".repeat(64);

afterEach(() => vi.unstubAllGlobals());

describe("KeyStone connector", () => {
  it("parses KeyStone and common variants", () => {
    expect(parseKeystoneAnchor({ id: "anc_1", status: "pending" })).toMatchObject({ externalId: "anc_1", status: "pending", receipts: [] });
    expect(parseKeystoneAnchor({ data: { anchorId: 7, status: "confirmed", anchors: [{ blockchain: "stellar", txHash: "t1", url: "https://x" }] } })).toMatchObject({
      externalId: "7",
      status: "anchored",
      receipts: [{ chain: "stellar", txHash: "t1", explorerUrl: "https://x" }],
    });
    // "anchored" without any receipt is not proof yet.
    expect(parseKeystoneAnchor({ id: "a", status: "anchored" }).status).toBe("pending");
  });

  it("anchors a hash with auth, tenant and idempotency headers", async () => {
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe("https://keystone.example/v1/anchors");
      const h = init.headers as Record<string, string>;
      expect(h.Authorization).toBe("Bearer ks_test");
      expect(h["X-Tenant-Id"]).toBe("cr");
      expect(h["Idempotency-Key"]).toBe("k1");
      expect(JSON.parse(String(init.body))).toMatchObject({ hash: H, hash_algorithm: "sha256" });
      return new Response(JSON.stringify({ id: "anc_9", status: "queued" }), { status: 202 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const res = await keystoneAdapter.anchor!({ sha256: H, label: "x", metadata: {}, idempotencyKey: "k1" }, creds, {});
    expect(res).toMatchObject({ externalId: "anc_9", status: "submitted" });
  });

  it("uses custom paths, reports a refused key, and treats 404 on verify as unknown", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.endsWith("/api/proof/" + H)) return new Response("{}", { status: 404 });
      if (url.endsWith("/health")) return new Response("ok", { status: 200 });
      return new Response(JSON.stringify({ error: "bad key" }), { status: 401 });
    }));
    expect(await keystoneAdapter.verifyHash!(H, { ...creds, verify_path: "/api/proof/{hash}" }, {})).toBeNull();
    const health = await keystoneAdapter.healthCheck(creds, {});
    expect(health).toMatchObject({ ok: false, message: expect.stringMatching(/refused the API key/) });
    await expect(keystoneAdapter.anchorStatus!("anc_1", creds, {})).rejects.toThrow(/refused the API key/);
  });

  it("requires https outside local development", () => {
    expect(keystoneAdapter.validateConfig!({}, { base_url: "http://keystone.example", api_key: "k" })).toMatch(/https/);
    expect(keystoneAdapter.validateConfig!({}, { base_url: "https://keystone.example", api_key: "k" })).toBeNull();
  });
});
