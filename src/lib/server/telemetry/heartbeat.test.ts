// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildHeartbeat, installId, maybeSendHeartbeat, resetHeartbeatState, telemetryDisabledReason, telemetryEndpoint } from "./heartbeat";

const SECRET = "a".repeat(64);

beforeEach(() => {
  resetHeartbeatState();
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("NEXT_PUBLIC_CHAINRIVALS_EDITION", "community");
  vi.stubEnv("CHAINRIVALS_TELEMETRY", "");
  vi.stubEnv("DO_NOT_TRACK", "");
  vi.stubEnv("APP_URL", "https://watchtower.example.org");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://xyz.supabase.co");
  vi.stubEnv("CONNECTORS_ENCRYPTION_KEY", SECRET);
  vi.stubEnv("OPENAI_API_KEY", "sk-test-secret");
  vi.stubEnv("CHAINRIVALS_TELEMETRY_URL", "https://cloud.example.com/api/telemetry/heartbeat");
});
afterEach(() => vi.unstubAllEnvs());

describe("install heartbeat", () => {
  it("is off for Cloud, opt-out, DO_NOT_TRACK and non-production", () => {
    expect(telemetryDisabledReason()).toBeNull();
    vi.stubEnv("CHAINRIVALS_TELEMETRY", "off");
    expect(telemetryDisabledReason()).toBe("opted_out");
    vi.stubEnv("CHAINRIVALS_TELEMETRY", "");
    vi.stubEnv("DO_NOT_TRACK", "1");
    expect(telemetryDisabledReason()).toBe("do_not_track");
    vi.stubEnv("DO_NOT_TRACK", "");
    vi.stubEnv("NODE_ENV", "development");
    expect(telemetryDisabledReason()).toBe("not_production");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_CHAINRIVALS_EDITION", "cloud");
    expect(telemetryDisabledReason()).toBe("cloud_edition");
  });

  it("sends only anonymous, non-identifying fields", () => {
    const hb = buildHeartbeat("cron");
    const json = JSON.stringify(hb);
    expect(hb.installId).toMatch(/^[0-9a-f]{32}$/);
    expect(hb.installId).toBe(installId());
    for (const secret of ["watchtower.example.org", "xyz.supabase.co", SECRET, "sk-test-secret"]) expect(json).not.toContain(secret);
    expect(Object.keys(hb).sort()).toEqual(["deploy", "edition", "features", "installId", "nodeMajor", "schema", "trigger", "version"]);
    expect(hb.features.aiProviders).toBe(1);
  });

  it("posts once per day at most and never to itself", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 202 }));
    expect(await maybeSendHeartbeat("cron", fetchImpl as any)).toBe("sent");
    expect(await maybeSendHeartbeat("cron", fetchImpl as any)).toBe("skipped");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect((fetchImpl.mock.calls[0] as any[])[0]).toBe(telemetryEndpoint());

    resetHeartbeatState();
    vi.stubEnv("APP_URL", "https://cloud.example.com");
    expect(await maybeSendHeartbeat("cron", fetchImpl as any)).toBe("disabled");
  });

  it("never throws when the network fails", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("offline");
    });
    expect(await maybeSendHeartbeat("startup", fetchImpl as any)).toBe("failed");
  });
});
