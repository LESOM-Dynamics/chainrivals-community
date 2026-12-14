// @vitest-environment node
/**
 * Keeps the run/deploy docs in step with the code:
 *   - every variable in .env.example is explained in docs/ENV_SETUP.md
 *   - every route under src/app/api is listed in docs/API.md
 *   - every migration in supabase/migrations is listed in docs/DATABASE.md
 *   - relative links in the deploy docs point at files that exist
 * Runs in both the Cloud and Community repositories.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

function walk(dir: string, match: (file: string) => boolean, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, match, out);
    else if (match(entry.name)) out.push(full);
  }
  return out;
}

describe("deploy docs stay complete", () => {
  it("documents every .env.example variable in docs/ENV_SETUP.md", () => {
    const vars = [...read(".env.example").matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1]);
    expect(vars.length).toBeGreaterThan(20);
    const doc = read("docs/ENV_SETUP.md");
    const missing = vars.filter((v) => !doc.includes(`\`${v}\``));
    expect(missing, "add these to docs/ENV_SETUP.md (section + variable reference)").toEqual([]);
  });

  it("lists every API route in docs/API.md", () => {
    const apiDir = path.join(root, "src/app/api");
    const routes = walk(apiDir, (f) => f === "route.ts").map(
      (f) => "/api/" + path.relative(apiDir, path.dirname(f)).split(path.sep).join("/"),
    );
    expect(routes.length).toBeGreaterThan(10);
    const doc = read("docs/API.md");
    const missing = routes.filter((r) => !doc.includes(`\`${r}\``) && !doc.includes(`${r}\``));
    expect(missing, "add these routes to docs/API.md").toEqual([]);
  });

  it("lists every migration in docs/DATABASE.md", () => {
    const migrations = fs.readdirSync(path.join(root, "supabase/migrations")).filter((f) => f.endsWith(".sql"));
    const doc = read("docs/DATABASE.md");
    const missing = migrations.filter((m) => !doc.includes(m));
    expect(missing, "add these migrations to the map in docs/DATABASE.md").toEqual([]);
  });

  it("has no broken relative links in the run/deploy docs", () => {
    const docs = [
      "README.md",
      "docs/README.md",
      "docs/DEPLOY.md",
      "docs/GETTING_STARTED.md",
      "docs/ENV_SETUP.md",
      "docs/PRODUCTION.md",
      "docs/SELF_HOSTING.md",
      "docs/SANDBOXES.md",
      "docs/DATABASE.md",
      "docs/API.md",
      "docs/EDITIONS.md",
      "docs/PRICING.md",
      "docs/TELEMETRY.md",
      "docs/ADMIN.md",
      "docs/AGENTS_API.md",
    ].filter((f) => fs.existsSync(path.join(root, f)));
    const broken: string[] = [];
    for (const rel of docs) {
      const body = read(rel).replace(/```[\s\S]*?```/g, "");
      for (const [, target] of body.matchAll(/\]\(([^)\s]+)\)/g)) {
        if (/^(https?:|mailto:|#)/.test(target)) continue;
        const file = target.split("#")[0];
        if (!fs.existsSync(path.resolve(path.dirname(path.join(root, rel)), file))) broken.push(`${rel} → ${target}`);
      }
    }
    expect(broken).toEqual([]);
  });
});
