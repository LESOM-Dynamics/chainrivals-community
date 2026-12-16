import { beforeEach, describe, expect, it, vi } from "vitest";

/** A tiny stand-in for the Supabase admin client: tables of rows, eq() filters, one maybeSingle(). */
type Row = Record<string, unknown>;
const db: { profiles: Row[]; organization_members: Row[]; organizations: Row[]; profilesColumnMissing: boolean } = {
  profiles: [],
  organization_members: [],
  organizations: [],
  profilesColumnMissing: false,
};
function table(name: keyof typeof db) {
  const filters: Array<[string, unknown]> = [];
  const q = {
    select: () => q,
    eq: (k: string, v: unknown) => (filters.push([k, v]), q),
    limit: () => q,
    maybeSingle: async () => {
      if (name === "profiles" && db.profilesColumnMissing) return { data: null, error: { message: "column profiles.active_org_id does not exist" } };
      const rows = (db[name] as Row[]).filter((r) => filters.every(([k, v]) => r[k] === v));
      return { data: rows[0] ?? null, error: null };
    },
  };
  return q;
}
vi.mock("@/lib/server/supabaseAdmin", () => ({ getSupabaseAdmin: () => ({ from: (n: keyof typeof db) => table(n) }) }));
const { activeOrgId } = await import("./orgs");

beforeEach(() => {
  db.profiles = [{ id: "u1", active_org_id: "team" }];
  db.organization_members = [
    { org_id: "personal", user_id: "u1", role: "owner" },
    { org_id: "team", user_id: "u1", role: "member" },
  ];
  db.profilesColumnMissing = false;
});

describe("activeOrgId", () => {
  it("uses the team the user switched to", async () => {
    expect(await activeOrgId("u1")).toBe("team");
  });

  it("falls back to the personal workspace once the user is removed from that team", async () => {
    db.organization_members = db.organization_members.filter((m) => m.org_id !== "team");
    expect(await activeOrgId("u1")).toBe("personal");
  });

  it("uses the personal workspace on Community databases (no active_org_id column)", async () => {
    db.profilesColumnMissing = true;
    expect(await activeOrgId("u1")).toBe("personal");
  });
});
