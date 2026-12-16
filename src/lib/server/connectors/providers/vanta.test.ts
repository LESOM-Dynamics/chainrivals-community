import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __clearVantaTokens, __setVantaSleep, vantaAdapter, vantaBase, vantaSync, vantaToken } from "./vanta";

const creds = { client_id: "vci_1", client_secret: "vcs_2", contracts_resource_id: "res_contracts", tasks_resource_id: "res_tasks" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
  __clearVantaTokens();
  __setVantaSleep(async () => {});
});
afterEach(() => vi.unstubAllGlobals());

describe("Vanta connector (Build Integrations, private app)", () => {
  it("only talks to Vanta's own API hosts", () => {
    expect(vantaBase({})).toBe("https://api.vanta.com");
    expect(vantaBase({ api_base: "https://api.vanta-gov.com/" })).toBe("https://api.vanta-gov.com");
    expect(() => vantaBase({ api_base: "https://evil.example" })).toThrow(/api.vanta.com/);
    expect(() => vantaBase({ api_base: "http://api.vanta.com" })).toThrow();
    expect(vantaAdapter.validateConfig!({}, { ...creds, api_base: "https://api.vanta.com.evil.example" })).toMatch(/api.vanta.com/);
    expect(vantaAdapter.validateConfig!({}, { client_id: "a", client_secret: "b" })).toMatch(/resource ID/);
    expect(vantaAdapter.validateConfig!({}, { ...creds, link_base_url: "http://cr.local" })).toMatch(/https/);
    expect(vantaAdapter.validateConfig!({}, creds)).toBeNull();
  });

  it("mints one client-credentials token with JSON and the write+read scopes, then reuses it", async () => {
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe("https://api.vanta.com/oauth/token");
      expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
      expect(JSON.parse(String(init.body))).toEqual({
        client_id: "vci_1",
        client_secret: "vcs_2",
        scope: "connectors.self:write-resource connectors.self:read-resource",
        grant_type: "client_credentials",
      });
      return json({ access_token: "tok1", expires_in: 3600, token_type: "Bearer" });
    });
    vi.stubGlobal("fetch", fetchMock);
    expect(await vantaToken(creds)).toBe("tok1");
    expect(await vantaToken(creds)).toBe("tok1");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("never reuses a cached token for a different secret", async () => {
    let n = 0;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      if (body.client_secret !== "vcs_2") return json({ error: "invalid_client" }, 401);
      return json({ access_token: `tok${++n}`, expires_in: 3600 });
    }));
    expect(await vantaToken(creds)).toBe("tok1");
    await expect(vantaToken({ ...creds, client_secret: "guessed" })).rejects.toThrow(/refused the client ID or secret/);
    expect(await vantaToken(creds)).toBe("tok1");
  });

  it("explains a refused secret", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ error: "invalid_client" }, 401)));
    await expect(vantaToken(creds)).rejects.toThrow(/refused the client ID or secret/);
  });

  it("PUTs the full state, re-mints once on 401 and backs off on 429", async () => {
    const calls: Array<{ url: string; method?: string; auth?: string; body?: any }> = [];
    let tokens = 0;
    let puts = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith("/oauth/token")) return json({ access_token: `tok${++tokens}`, expires_in: 3600 });
      calls.push({ url, method: init.method, auth: (init.headers as Record<string, string>).Authorization, body: JSON.parse(String(init.body)) });
      puts++;
      if (puts === 1) return json({ error: "expired" }, 401);
      if (puts === 2) return json({ error: "slow down" }, 429);
      return json({ success: true });
    }));
    const resources = [{ displayName: "Vault (ethereum)", uniqueId: "chainrivals:contract:ethereum:0xabc", externalUrl: "https://cr.example/monitor?contract=1", customProperties: { chain: "ethereum" } }];
    const res = await vantaSync(creds, "custom_resource", "res_contracts", resources);
    expect(res.success).toBe(true);
    expect(calls.map((c) => c.auth)).toEqual(["Bearer tok1", "Bearer tok2", "Bearer tok2"]);
    expect(calls[2]).toMatchObject({ url: "https://api.vanta.com/v1/resources/custom_resource", method: "PUT", body: { resourceId: "res_contracts", resources } });
  });

  it("refuses more than Vanta's 10,000 per sync before sending anything", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(vantaSync(creds, "security_task", "res_tasks", new Array(10_001).fill({}))).rejects.toThrow(/10000/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a sync over Vanta's 10 MB limit before sending anything", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const big = Array.from({ length: 5000 }, (_, i) => ({ uniqueId: `u${i}`, displayName: "x".repeat(2000) }));
    await expect(vantaSync(creds, "custom_resource", "res_contracts", big)).rejects.toThrow(/10 MB/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is published as a ChainRivals integration, not by Vanta", () => {
    expect(vantaAdapter.manifest.publisher).toBe("ChainRivals");
    expect(vantaAdapter.manifest.description).toMatch(/not affiliated with or endorsed by Vanta/);
  });

  it("health check reads each configured resource and names a wrong resource ID", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.endsWith("/oauth/token")) return json({ access_token: "t", expires_in: 3600 });
      if (url.includes("custom_resource?resourceId=res_contracts")) return json({ resources: [{ uniqueId: "a" }, { uniqueId: "b" }] });
      return json({ message: "not found" }, 404);
    }));
    const health = await vantaAdapter.healthCheck(creds, {});
    expect(health.ok).toBe(true);
    expect(health.health).toBe("degraded");
    expect(health.message).toMatch(/monitored contracts \(2 in Vanta\)/);
    expect(health.message).toMatch(/Resources tab/);
  });
});
