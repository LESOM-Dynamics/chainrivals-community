import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import type { CommandSpec, EgressPolicy, ExecResult, JobEvent, SandboxFile } from "./protocol";

/* ── findings ──────────────────────────────────────────────────────────── */

export const FINDING_PREFIX = "::finding::";

/** Lines like `::finding::{"title":"…","severity":"high"}` printed by a job become findings. */
export function parseFindings(stdout: string): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const raw of stdout.split("\n")) {
    const line = raw.trim();
    if (!line.startsWith(FINDING_PREFIX)) continue;
    try {
      const obj = JSON.parse(line.slice(FINDING_PREFIX.length));
      if (obj && typeof obj === "object" && !Array.isArray(obj) && typeof obj.title === "string") out.push(obj);
    } catch {
      /* not JSON: ignore */
    }
    if (out.length >= 100) break;
  }
  return out;
}

export function findingKey(f: Record<string, unknown>): string {
  return String(f.key || `${f.title}|${f.txHash || ""}|${f.address || ""}`);
}

/* ── secrets never leave the machine ───────────────────────────────────── */

export function redact(text: string, secrets: Record<string, string>): string {
  let out = text;
  for (const [name, value] of Object.entries(secrets)) {
    if (value && value.length >= 6) out = out.split(value).join(`[secret:${name}]`);
  }
  return out;
}

export function redactDeep<T>(value: T, secrets: Record<string, string>): T {
  if (typeof value === "string") return redact(value, secrets) as unknown as T;
  if (Array.isArray(value)) return value.map((v) => redactDeep(v, secrets)) as unknown as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = redactDeep(v, secrets);
    return out as T;
  }
  return value;
}

/* ── shared folders: copied into the sandbox, text files only ─────────── */

const SKIP_DIRS = new Set([".git", "node_modules", "out", "cache", ".next", "dist", "target", "broadcast", "__pycache__", ".venv", "venv"]);
export const SHARE_LIMITS = { files: 2000, fileBytes: 1_000_000, totalBytes: 20_000_000 };

export function readShare(name: string, root: string): { files: SandboxFile[]; skipped: number } {
  const files: SandboxFile[] = [];
  let total = 0;
  let skipped = 0;
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (files.length >= SHARE_LIMITS.files) return;
      const full = join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      const size = statSync(full).size;
      if (size > SHARE_LIMITS.fileBytes || total + size > SHARE_LIMITS.totalBytes) {
        skipped++;
        continue;
      }
      const buf = readFileSync(full);
      if (buf.subarray(0, 8192).includes(0)) {
        skipped++;
        continue;
      }
      total += size;
      files.push({ path: `shares/${name}/${relative(root, full).split(sep).join("/")}`, content: buf.toString("utf8") });
    }
  };
  walk(root);
  return { files, skipped };
}

/* ── results ───────────────────────────────────────────────────────────── */

function tail(text: string, bytes: number): string {
  return text.length <= bytes ? text : `…[${text.length - bytes} bytes cut]\n${text.slice(-bytes)}`;
}

export function shapeResult(r: ExecResult, policy: CommandSpec["resultPolicy"]): Record<string, unknown> {
  if (policy === "summary") {
    const lines = `${r.stdout}\n${r.stderr}`.trim().split("\n").filter((l) => !l.startsWith(FINDING_PREFIX));
    return { exitCode: r.exitCode, durationMs: r.durationMs, timedOut: Boolean(r.timedOut), tail: lines.slice(-20).join("\n") };
  }
  return { exitCode: r.exitCode, durationMs: r.durationMs, timedOut: Boolean(r.timedOut), stdout: tail(r.stdout, 64_000), stderr: tail(r.stderr, 16_000) };
}

export interface PreparedCommand {
  files: SandboxFile[];
  env: Record<string, string>;
  egress: EgressPolicy;
  timeoutMs: number;
  usedSecrets: Record<string, string>;
  notes: string[];
}

/** Resolve a command's local references (secrets, shares). Throws with an actionable message. */
export function prepareCommand(spec: CommandSpec, local: { secrets: Record<string, string>; shares: Record<string, string> }): PreparedCommand {
  const usedSecrets: Record<string, string> = {};
  for (const name of spec.secretRefs || []) {
    if (!(name in local.secrets)) throw new Error(`Secret ${name} is not set on this machine. Run: chainrivals-agent secrets set ${name}`);
    usedSecrets[name] = local.secrets[name];
  }
  const files: SandboxFile[] = [...(spec.files || [])];
  const env: Record<string, string> = { ...(spec.env || {}) };
  const notes: string[] = [];
  for (const name of spec.shareRefs || []) {
    const root = local.shares[name];
    if (!root) throw new Error(`Folder ${name} is not shared on this machine. Run: chainrivals-agent shares add ${name} <path>`);
    const { files: shared, skipped } = readShare(name, root);
    files.push(...shared);
    env[`CR_SHARE_${name.toUpperCase()}`] = `shares/${name}`;
    notes.push(`Shared folder ${name}: ${shared.length} files${skipped ? `, ${skipped} skipped (binary or too large)` : ""}.`);
  }
  let egress: EgressPolicy = spec.egress || { mode: "deny-all" };
  if (spec.allowSecretHosts && egress.mode !== "allow-all") {
    const hosts = Object.values(usedSecrets)
      .map((v) => {
        try {
          const u = new URL(v);
          return u.protocol === "https:" || u.protocol === "http:" || u.protocol === "wss:" ? u.hostname : null;
        } catch {
          return null;
        }
      })
      .filter((h): h is string => Boolean(h));
    if (hosts.length) {
      egress = { mode: "allowlist", domains: [...new Set([...(egress.mode === "allowlist" ? egress.domains : []), ...hosts])] };
      notes.push(`Network opened only to ${hosts.length === 1 ? "the host" : "the hosts"} of the referenced secrets.`);
    }
  }
  return {
    files,
    env: { ...env, ...usedSecrets },
    egress,
    timeoutMs: Math.min(Math.max(spec.timeoutMs || 300_000, 5_000), 3_600_000),
    usedSecrets,
    notes,
  };
}

export function findingEvents(stdout: string, seen?: Set<string>): JobEvent[] {
  const events: JobEvent[] = [];
  for (const f of parseFindings(stdout)) {
    const key = findingKey(f);
    if (seen) {
      if (seen.has(key)) continue;
      seen.add(key);
      if (seen.size > 5000) seen.delete(seen.values().next().value as string);
    }
    events.push({ type: "finding", data: { ...f, key } });
  }
  return events;
}
