#!/usr/bin/env node
/**
 * ChainRivals Runner — open-source sandbox service (AGPL-3.0).
 *
 * Runs untrusted commands (Foundry PoCs, fuzzers, exploit replays) for ChainRivals
 * WatchTower / Investigator. Deploy on Railway, Fly.io, Render, a VPS or docker
 * compose, then connect it in ChainRivals → Connectors with its URL + token.
 *
 * Isolation model (defence in depth — the container/VM you deploy into is the outer wall):
 *   - every sandbox gets its own directory AND its own unprivileged uid
 *     (when the runner runs as root, commands drop to that uid)
 *   - commands get a scrubbed environment (never the runner token)
 *   - per-command timeout kills the whole process group; output is capped
 *   - sandboxes expire (TTL) and are wiped
 *   - optional egress enforcement (RUNNER_EGRESS_MODE=iptables, needs NET_ADMIN):
 *     per-uid iptables rules allow only the resolved IPs of allowlisted hosts
 *
 * Zero dependencies; Node >= 20.
 */
import { createServer } from "node:http";
import { spawn, execFileSync } from "node:child_process";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { promises as fs, existsSync } from "node:fs";
import { lookup } from "node:dns/promises";
import path from "node:path";

const VERSION = "1.0.0";
const PORT = Number(process.env.PORT || 8787);
const TOKEN = process.env.RUNNER_TOKEN || "";
const ROOT = path.resolve(process.env.SANDBOX_ROOT || "/tmp/chainrivals-sandboxes");
const MAX_SANDBOXES = Number(process.env.RUNNER_MAX_SANDBOXES || 4);
const MAX_TTL_MS = Number(process.env.RUNNER_MAX_TTL_MS || 15 * 60_000);
const MAX_EXEC_MS = Number(process.env.RUNNER_MAX_EXEC_MS || 10 * 60_000);
const MAX_OUTPUT = Number(process.env.RUNNER_MAX_OUTPUT_BYTES || 2_000_000);
const MAX_BODY = 5_000_000;
const UID_BASE = Number(process.env.RUNNER_UID_BASE || 20000);
const EGRESS_MODE = process.env.RUNNER_EGRESS_MODE === "iptables" ? "iptables" : "none";
const IS_ROOT = typeof process.getuid === "function" && process.getuid() === 0;
const BASE_PATH = process.env.RUNNER_PATH || "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";

if (!TOKEN || TOKEN.length < 24) {
  console.error("RUNNER_TOKEN must be set (>= 24 chars). Generate: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\"");
  process.exit(1);
}

/** @type {Map<string, {id:string, dir:string, uid:number|null, expiresAt:number, env:Record<string,string>, egress:any, running:Set<any>}>} */
const sandboxes = new Map();
const usedUids = new Set();

function json(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(text);
}

function authorized(req) {
  const header = req.headers.authorization || "";
  const given = Buffer.from(header.startsWith("Bearer ") ? header.slice(7) : "");
  const expected = Buffer.from(TOKEN);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw Object.assign(new Error("Body too large"), { status: 413 });
    chunks.push(chunk);
  }
  if (!size) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw Object.assign(new Error("Invalid JSON"), { status: 400 });
  }
}

function safeJoin(base, rel) {
  if (typeof rel !== "string" || !rel || rel.includes("\0")) throw Object.assign(new Error("Invalid path"), { status: 400 });
  const full = path.resolve(base, rel);
  if (full !== base && !full.startsWith(base + path.sep)) throw Object.assign(new Error("Path escapes sandbox"), { status: 400 });
  return full;
}

function cleanEnv(env) {
  const out = {};
  for (const [k, v] of Object.entries(env || {})) {
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) && typeof v === "string" && !k.startsWith("RUNNER_")) out[k] = v;
  }
  return out;
}

function allocUid() {
  if (!IS_ROOT) return null;
  for (let i = 0; i < 1000; i++) {
    const uid = UID_BASE + i;
    if (!usedUids.has(uid)) {
      usedUids.add(uid);
      return uid;
    }
  }
  throw Object.assign(new Error("No free sandbox uid"), { status: 503 });
}

/* ── optional egress enforcement (iptables owner match) ─────────────────── */
function ipt(args) {
  execFileSync("iptables", ["-w", ...args], { stdio: "ignore" });
}
function chainName(uid) {
  return `CRSBX${uid}`;
}
async function applyEgress(sbx, egress) {
  sbx.egress = egress;
  if (EGRESS_MODE !== "iptables" || sbx.uid == null) return;
  const chain = chainName(sbx.uid);
  try { ipt(["-N", chain]); } catch { /* exists */ }
  ipt(["-F", chain]);
  try { ipt(["-D", "OUTPUT", "-m", "owner", "--uid-owner", String(sbx.uid), "-j", chain]); } catch { /* not yet linked */ }
  ipt(["-I", "OUTPUT", "-m", "owner", "--uid-owner", String(sbx.uid), "-j", chain]);
  ipt(["-A", chain, "-o", "lo", "-j", "ACCEPT"]);
  if (egress?.mode === "allow-all") {
    ipt(["-A", chain, "-j", "ACCEPT"]);
    return;
  }
  if (egress?.mode === "allowlist") {
    ipt(["-A", chain, "-p", "udp", "--dport", "53", "-j", "ACCEPT"]);
    ipt(["-A", chain, "-p", "tcp", "--dport", "53", "-j", "ACCEPT"]);
    for (const host of egress.domains || []) {
      const name = String(host).replace(/^\*\./, "");
      const addrs = await lookup(name, { all: true }).catch(() => []);
      for (const a of addrs) if (a.family === 4) ipt(["-A", chain, "-d", a.address, "-j", "ACCEPT"]);
    }
  }
  ipt(["-A", chain, "-j", "REJECT"]);
}
function dropEgress(sbx) {
  if (EGRESS_MODE !== "iptables" || sbx.uid == null) return;
  const chain = chainName(sbx.uid);
  try { ipt(["-D", "OUTPUT", "-m", "owner", "--uid-owner", String(sbx.uid), "-j", chain]); } catch {}
  try { ipt(["-F", chain]); ipt(["-X", chain]); } catch {}
}
function egressEnforcement() {
  if (EGRESS_MODE !== "iptables" || !IS_ROOT) return "none";
  try { ipt(["-L", "OUTPUT", "-n"]); return "dynamic"; } catch { return "none"; }
}
const ENFORCEMENT = egressEnforcement();

/* ── sandbox lifecycle ──────────────────────────────────────────────────── */
async function createSandbox(body) {
  if (sandboxes.size >= MAX_SANDBOXES) throw Object.assign(new Error("Runner at capacity, retry shortly"), { status: 429 });
  const id = randomUUID();
  const dir = path.join(ROOT, id);
  const home = path.join(dir, "home");
  const work = path.join(dir, "work");
  await fs.mkdir(home, { recursive: true, mode: 0o700 });
  await fs.mkdir(work, { recursive: true, mode: 0o700 });
  // Seed a private copy of pre-installed solc builds (never shared writable state).
  if (process.env.SVM_SEED_DIR && existsSync(process.env.SVM_SEED_DIR)) {
    await fs.cp(process.env.SVM_SEED_DIR, path.join(home, ".svm"), { recursive: true });
  }
  const uid = allocUid();
  if (uid != null) execFileSync("chown", ["-R", `${uid}:${uid}`, dir]);
  const ttl = Math.min(Number(body.timeoutMs) || MAX_TTL_MS, MAX_TTL_MS);
  const sbx = { id, dir, home, work, uid, expiresAt: Date.now() + ttl, env: cleanEnv(body.env), egress: null, running: new Set() };
  sandboxes.set(id, sbx);
  try {
    await applyEgress(sbx, body.egress || { mode: "deny-all" });
  } catch (e) {
    await destroySandbox(sbx);
    throw Object.assign(new Error(`Egress setup failed: ${e.message}`), { status: 500 });
  }
  return { id, workdir: work, egressEnforcement: ENFORCEMENT, expiresAt: new Date(sbx.expiresAt).toISOString() };
}

async function destroySandbox(sbx) {
  sandboxes.delete(sbx.id);
  for (const child of sbx.running) {
    try { process.kill(-child.pid, "SIGKILL"); } catch {}
  }
  dropEgress(sbx);
  if (sbx.uid != null) usedUids.delete(sbx.uid);
  await fs.rm(sbx.dir, { recursive: true, force: true }).catch(() => undefined);
}

async function writeFiles(sbx, files) {
  if (!Array.isArray(files) || files.length > 200) throw Object.assign(new Error("files must be an array (max 200)"), { status: 400 });
  for (const f of files) {
    const full = safeJoin(sbx.work, f.path);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, String(f.content ?? ""), { mode: typeof f.mode === "number" ? f.mode & 0o755 : 0o644 });
  }
  if (sbx.uid != null) execFileSync("chown", ["-R", `${sbx.uid}:${sbx.uid}`, sbx.work]);
}

function exec(sbx, body) {
  return new Promise((resolve) => {
    const command = String(body.command || "");
    if (!command) return resolve({ exitCode: 2, stdout: "", stderr: "command required", durationMs: 0 });
    const cwd = body.cwd ? safeJoin(sbx.work, body.cwd) : sbx.work;
    const timeoutMs = Math.min(Number(body.timeoutMs) || MAX_EXEC_MS, MAX_EXEC_MS, Math.max(1000, sbx.expiresAt - Date.now()));
    const env = {
      PATH: BASE_PATH,
      HOME: sbx.home,
      LANG: "C.UTF-8",
      TMPDIR: sbx.home,
      ...(process.env.FORGE_STD_DIR ? { FORGE_STD_DIR: process.env.FORGE_STD_DIR } : {}),
      ...sbx.env,
      ...cleanEnv(body.env),
    };
    const started = Date.now();
    const child = spawn("bash", ["-c", command], {
      cwd,
      env,
      detached: true,
      ...(sbx.uid != null ? { uid: sbx.uid, gid: sbx.uid } : {}),
    });
    sbx.running.add(child);
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const cap = (buf, chunk) => (buf.length >= MAX_OUTPUT ? buf : buf + chunk.toString("utf8").slice(0, MAX_OUTPUT - buf.length));
    child.stdout.on("data", (c) => { stdout = cap(stdout, c); });
    child.stderr.on("data", (c) => { stderr = cap(stderr, c); });
    const timer = setTimeout(() => {
      timedOut = true;
      try { process.kill(-child.pid, "SIGKILL"); } catch {}
    }, timeoutMs);
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      sbx.running.delete(child);
      resolve({
        exitCode: timedOut ? 124 : code ?? (signal ? 137 : 1),
        stdout,
        stderr,
        durationMs: Date.now() - started,
        ...(timedOut ? { timedOut: true } : {}),
      });
    });
    child.on("error", (e) => {
      clearTimeout(timer);
      sbx.running.delete(child);
      resolve({ exitCode: 127, stdout, stderr: `${stderr}${e.message}`, durationMs: Date.now() - started });
    });
  });
}

function forgeVersion() {
  try {
    return execFileSync("forge", ["--version"], { encoding: "utf8" }).split("\n")[0].trim();
  } catch {
    return null;
  }
}
const FORGE = forgeVersion();

/* ── HTTP ───────────────────────────────────────────────────────────────── */
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", "http://runner");
    const parts = url.pathname.split("/").filter(Boolean); // v1, sandboxes, :id, action

    if (req.method === "GET" && url.pathname === "/v1/health") {
      if (!authorized(req)) return json(res, 200, { ok: true, version: VERSION });
      return json(res, 200, { ok: true, version: VERSION, forge: FORGE, egressEnforcement: ENFORCEMENT, isolation: IS_ROOT ? "uid-per-sandbox" : "shared-uid", active: sandboxes.size, capacity: MAX_SANDBOXES });
    }
    if (!authorized(req)) return json(res, 401, { error: "Unauthorized" });
    if (parts[0] !== "v1" || parts[1] !== "sandboxes") return json(res, 404, { error: "Not found" });

    if (req.method === "POST" && parts.length === 2) return json(res, 201, await createSandbox(await readBody(req)));

    const sbx = sandboxes.get(parts[2] || "");
    if (!sbx) return json(res, 404, { error: "Unknown or expired sandbox" });
    const action = parts[3] || "";

    if (req.method === "DELETE" && !action) {
      await destroySandbox(sbx);
      return json(res, 200, { ok: true });
    }
    if (req.method === "PUT" && action === "files") {
      await writeFiles(sbx, (await readBody(req)).files);
      return json(res, 200, { ok: true });
    }
    if (req.method === "POST" && action === "exec") return json(res, 200, await exec(sbx, await readBody(req)));
    if (req.method === "PUT" && action === "egress") {
      if (ENFORCEMENT !== "dynamic") return json(res, 409, { error: "Egress enforcement is not enabled on this runner." });
      await applyEgress(sbx, (await readBody(req)).egress);
      return json(res, 200, { ok: true });
    }
    return json(res, 404, { error: "Not found" });
  } catch (e) {
    return json(res, e.status || 500, { error: e.message || "Runner error" });
  }
});

setInterval(() => {
  const now = Date.now();
  for (const sbx of sandboxes.values()) if (sbx.expiresAt <= now) void destroySandbox(sbx);
}, 15_000).unref();

await fs.mkdir(ROOT, { recursive: true, mode: 0o711 });
server.listen(PORT, () => {
  console.log(`ChainRivals Runner ${VERSION} on :${PORT} · forge=${FORGE || "missing"} · isolation=${IS_ROOT ? "uid-per-sandbox" : "shared-uid"} · egress=${ENFORCEMENT}`);
});

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, async () => {
    await Promise.all([...sandboxes.values()].map((s) => destroySandbox(s)));
    process.exit(0);
  });
}
