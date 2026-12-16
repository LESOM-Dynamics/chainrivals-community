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
  "src/app/api/cron/directory-check",
  "src/app/admin",
  "src/app/api/admin",
  "src/app/api/telemetry",
  "src/app/agents",
  "src/app/api/mcp",
  "src/app/api/agent",
  "supabase/migrations/20261119180000_investigator_ir.sql",
  "supabase/migrations/20261125000000_investigator_entitlements.sql",
  "supabase/migrations/20261130000000_investigator_sandbox_replay.sql",
  "supabase/migrations/20261201100000_admin_governance_telemetry.sql",
  "supabase/migrations/20261202000000_agent_api.sql",
  "supabase/migrations/20261205000000_investigator_production.sql",
  "supabase/migrations/20261215000000_compute_cloud.sql",
  "supabase/migrations/20261215020000_investigator_bridge_links.sql",
  "supabase/migrations/20261215030000_freeze_directory_upkeep.sql",
  "supabase/migrations/20261216000000_investigator_claim_ledger.sql",
  "supabase/migrations/20261217000000_investigator_closed_at.sql",
  "src/app/api/cloud",
  "src/app/verify",
  "src/app/api/verify",
  ".github/workflows/investigator-watch.yml",
  ".github/workflows/directory-check.yml",
  "docs/INVESTIGATOR.md",
  "docs/ADMIN.md",
  "docs/AGENTS_API.md",
  "docs/CLOUD_COMPUTE.md",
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
