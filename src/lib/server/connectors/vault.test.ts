// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decryptCredentials, encryptCredentials, connectorsVaultConfigured } from "./vault";

beforeEach(() => {
  vi.stubEnv("CONNECTORS_ENCRYPTION_KEY", "test-connectors-encryption-key-32b!!");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("connector vault", () => {
  it("encrypts and decrypts credentials round-trip", () => {
    expect(connectorsVaultConfigured()).toBe(true);
    const payload = encryptCredentials({ api_key: "secret", price_id: "price_123" });
    expect(payload).toMatch(/^v1:/);
    expect(decryptCredentials(payload)).toEqual({ api_key: "secret", price_id: "price_123" });
  });

  it("returns empty object for empty payload", () => {
    expect(decryptCredentials(null)).toEqual({});
    expect(decryptCredentials(undefined)).toEqual({});
  });
});
