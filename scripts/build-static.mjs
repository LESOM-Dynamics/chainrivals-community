// Lovable hosting serves static files from dist/. Next API route handlers can't be
// statically exported, so they are moved aside during the export build and restored after.
// On Vercel (and anywhere STATIC_EXPORT=0) the app needs its API routes, so this runs a
// normal server build instead; vercel.json also pins `next build` for Vercel.
import { execSync } from "node:child_process";
import { existsSync, renameSync, rmSync } from "node:fs";

if (process.env.VERCEL || process.env.STATIC_EXPORT === "0") {
  execSync("next build", { stdio: "inherit" });
  process.exit(0);
}

const api = "src/app/api", tmp = ".api-stash";
if (existsSync(tmp)) renameSync(tmp, api);
renameSync(api, tmp);
try {
  rmSync("dist", { recursive: true, force: true });
  execSync("next build", { stdio: "inherit", env: { ...process.env, STATIC_EXPORT: "1" } });
} finally {
  renameSync(tmp, api);
}
