/**
 * Single source of truth for the open-core boundary.
 *
 * CLOUD_ONLY_PATHS are closed-source (ChainRivals Commercial License, src/ee/LICENSE)
 * and are removed by `npm run export:community` before anything is published.
 * Everything else is the Community edition (WatchTower), AGPL-3.0.
 *
 * Used by: eslint.config.mjs (import boundary) and scripts/export-community.mjs.
 */
export const CLOUD_ONLY_PATHS = [
  "src/ee",
  "src/app/investigator",
  "src/app/api/investigations",
  "src/app/api/interventions",
  "src/app/api/entities",
  "src/app/api/investigator",
  "src/app/api/cron/investigation-watch",
  "src/app/admin",
  "src/app/api/admin",
  "src/app/api/telemetry",
  "supabase/migrations/20261119180000_investigator_ir.sql",
  "supabase/migrations/20261125000000_investigator_entitlements.sql",
  "supabase/migrations/20261130000000_investigator_sandbox_replay.sql",
  "supabase/migrations/20261201100000_admin_governance_telemetry.sql",
  "docs/INVESTIGATOR.md",
  "docs/ADMIN.md",
];

/** Internal-only material that should never reach the public repo either. */
export const PRIVATE_ONLY_PATHS = [
  ".env",
  ".tmp-mcp-issue.md",
  ".lovable",
  "memory",
  "graphify-out",
  "docs/SUBMISSION.md",
  "scripts/export-community.mjs",
  ".claude/settings.local.json",
];

/** Glob patterns (ESLint flat-config style) for files allowed to import "@/ee/*". */
export const EE_IMPORT_ALLOWED_GLOBS = CLOUD_ONLY_PATHS.filter((p) => p.startsWith("src/")).map((p) =>
  /\.[cm]?[jt]sx?$/.test(p) ? p : `${p}/**`,
);
