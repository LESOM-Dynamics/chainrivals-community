#!/usr/bin/env node
/**
 * Export the ChainRivals Community edition (WatchTower, AGPL-3.0) from this private
 * Cloud repository into a clean directory that can be pushed to the public repo.
 *
 *   node scripts/export-community.mjs ../chainrivals-community [--force]
 *
 * - Copies git-tracked files only (untracked/ignored files such as .env never leave).
 * - Drops everything in CLOUD_ONLY_PATHS and PRIVATE_ONLY_PATHS (editions.config.mjs).
 * - Writes Community replacements (Investigator upsell route, Cloud-free vercel.json).
 * - Fails if any closed-source marker or "@/ee" import survives.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CLOUD_ONLY_PATHS, PRIVATE_ONLY_PATHS } from "../editions.config.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const force = args.includes("--force");
const outArg = args.find((a) => !a.startsWith("--"));
if (!outArg) {
  console.error("Usage: node scripts/export-community.mjs <outDir> [--force]");
  process.exit(1);
}
const out = path.resolve(process.cwd(), outArg);
if (out === root || out.startsWith(root + path.sep)) {
  console.error("Refusing to export inside the source repository.");
  process.exit(1);
}
if (fs.existsSync(out) && fs.readdirSync(out).filter((f) => f !== ".git").length > 0) {
  if (!force) {
    console.error(`${out} is not empty. Pass --force to replace its contents (a .git folder is kept).`);
    process.exit(1);
  }
  for (const entry of fs.readdirSync(out)) {
    if (entry !== ".git") fs.rmSync(path.join(out, entry), { recursive: true, force: true });
  }
}

const excluded = [...CLOUD_ONLY_PATHS, ...PRIVATE_ONLY_PATHS].map((p) => p.replace(/\\/g, "/").replace(/\/$/, ""));
const isExcluded = (file) => excluded.some((p) => file === p || file.startsWith(`${p}/`));

const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
  .split("\0")
  .filter(Boolean);

let copied = 0;
let skipped = 0;
for (const file of tracked) {
  if (isExcluded(file)) {
    skipped++;
    continue;
  }
  const src = path.join(root, file);
  if (!fs.existsSync(src)) continue; // deleted in working tree
  const dest = path.join(out, file);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  copied++;
}

/* ── Community replacements ─────────────────────────────────────────── */
const write = (rel, content) => {
  const dest = path.join(out, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, content);
};

write(
  "src/app/investigator/[[...slug]]/page.tsx",
  `"use client";

import { InvestigatorUpsell } from "@/components/editions/InvestigatorUpsell";

/** Community edition: Investigator is a ChainRivals Cloud module. */
export default function InvestigatorCloudOnlyPage() {
  return <InvestigatorUpsell reason="edition" />;
}
`,
);

write(
  "docs/INVESTIGATOR.md",
  `# Investigator (ChainRivals Cloud)

Investigator — incident response, cross-chain fund tracing, entity attribution and
freeze/intervention requests — is a closed-source module that runs only on
ChainRivals Cloud. It is not part of this repository and cannot be self-hosted.

Self-hosted WatchTower can escalate any Threat Monitor alert to ChainRivals Cloud
("Escalate to ChainRivals Investigator"). Configure the target with
\`NEXT_PUBLIC_CHAINRIVALS_CLOUD_URL\`. See [EDITIONS.md](EDITIONS.md).
`,
);

// Public repo only: CLA check on pull requests (signatures stored in this repo).
write(
  ".github/workflows/cla.yml",
  `name: CLA

on:
  issue_comment:
    types: [created]
  pull_request_target:
    types: [opened, closed, synchronize]

permissions:
  actions: write
  contents: write
  pull-requests: write
  statuses: write

jobs:
  cla:
    runs-on: ubuntu-latest
    steps:
      - name: CLA Assistant
        if: (github.event.comment.body == 'recheck' || github.event.comment.body == 'I have read the ChainRivals CLA Document and I hereby sign the CLA') || github.event_name == 'pull_request_target'
        uses: contributor-assistant/github-action@v2.6.1
        env:
          GITHUB_TOKEN: \${{ secrets.GITHUB_TOKEN }}
        with:
          path-to-signatures: signatures/version1/cla.json
          path-to-document: https://github.com/\${{ github.repository }}/blob/main/CLA.md
          branch: main
          allowlist: dependabot[bot],github-actions[bot]
          custom-pr-sign-comment: I have read the ChainRivals CLA Document and I hereby sign the CLA
`,
);

const vercelPath = path.join(out, "vercel.json");
if (fs.existsSync(vercelPath)) {
  const vercel = JSON.parse(fs.readFileSync(vercelPath, "utf8"));
  vercel.crons = (vercel.crons || []).filter((c) => !c.path.startsWith("/api/cron/investigation-watch"));
  fs.writeFileSync(vercelPath, JSON.stringify(vercel, null, 2) + "\n");
}

/* ── Leak checks ────────────────────────────────────────────────────── */
const problems = [];
// Built at runtime so this script does not match its own leak check.
const COMMERCIAL_MARKER = ["Licensed under the ChainRivals", "Commercial License"].join(" ");
const textExt = /\.(m?[jt]sx?|json|md|mdx|sql|toml|ya?ml|css|html|txt|env|example)$/i;
const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".git" || entry.name === "node_modules") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (textExt.test(entry.name) || entry.name.startsWith(".env")) {
      const rel = path.relative(out, full).replace(/\\/g, "/");
      if (/^\.env(\.|$)/.test(entry.name) && entry.name !== ".env.example") problems.push(`${rel}: environment file`);
      const body = fs.readFileSync(full, "utf8");
      if (/from\s+["']@\/ee[/"']|import\(\s*["']@\/ee[/"']/.test(body)) problems.push(`${rel}: imports @/ee`);
      if (body.includes(COMMERCIAL_MARKER)) problems.push(`${rel}: commercial-licensed source`);
    }
  }
};
walk(out);
if (fs.existsSync(path.join(out, "src/ee"))) problems.push("src/ee: present");

if (problems.length) {
  console.error("\nCommunity export FAILED — closed-source material would leak:\n  " + problems.join("\n  "));
  process.exit(2);
}

console.log(`Community edition exported to ${out}`);
console.log(`  ${copied} files copied, ${skipped} Cloud/private files excluded.`);
console.log("  Next: cd there, npm install, NEXT_PUBLIC_CHAINRIVALS_EDITION=community npm run typecheck && npm test");
