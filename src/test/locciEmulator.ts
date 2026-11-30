/**
 * Test-only Locci Box emulator.
 *
 * Speaks Locci's REST box API with the semantics of Locci's server
 * (src/routes/boxes.ts + src/services/BoxService.ts in miketeddyomondi/locci-box):
 * {success, data|error} envelopes, Bearer auth, create/reattach on POST /api/boxes,
 * `sh -c` exec in /workspace with a seconds timeout (exit 124 + timed_out),
 * output kept from the end at 100k chars, 5 MiB writes (413), stop keeps the disk,
 * DELETE removes it. Each box is a real directory with its own HOME, so state
 * (installed forge, caches) persists across calls exactly like a box's disk.
 *
 * It does NOT give microVM isolation: commands run as local processes. Paths
 * under /workspace are mapped to the box's directory. Use it to test the
 * adapter, pooling and failover end to end; use a real LOCCI_API_KEY for the
 * live conformance check.
 */
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";

interface Box {
  box_id: string;
  name: string | null;
  status: "running" | "stopped";
  root: string;
  created_at: string;
  last_used_at: string;
}

const MAX_OUTPUT_CHARS = 100_000;
const MAX_WRITE_BYTES = 5 * 1024 * 1024;

export interface LocciEmulatorOptions {
  apiKey: string;
  /** Copied into each new box's HOME (e.g. a ~/.svm with solc builds, when soliditylang.org is unreachable). */
  seedHome?: Record<string, string>;
  /** PATH inside boxes. Defaults to a system PATH without any host Foundry. */
  path?: string;
  maxExecSeconds?: number;
  /** Extra env for box processes (e.g. an outbound proxy the test host needs). */
  extraEnv?: Record<string, string>;
}

export class LocciEmulator {
  readonly boxes = new Map<string, Box>();
  /** Fault injection: answer box creation with this HTTP status. */
  failCreateStatus: number | null = null;
  readonly log: string[] = [];
  private server: Server | null = null;
  private n = 0;
  private readonly base = mkdtempSync(join(tmpdir(), "locci-emu-"));
  url = "";

  constructor(private readonly opts: LocciEmulatorOptions) {}

  async start(port = 0): Promise<string> {
    this.server = createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((r) => this.server!.listen(port, "127.0.0.1", () => r()));
    const addr = this.server.address();
    this.url = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : port}`;
    return this.url;
  }

  async stop() {
    await new Promise<void>((r) => (this.server ? this.server.close(() => r()) : r()));
    rmSync(this.base, { recursive: true, force: true });
  }

  /** Real path on disk for a path inside a box. */
  hostPath(boxId: string, guestPath: string): string {
    const box = this.boxes.get(boxId)!;
    return join(box.root, posix.resolve("/workspace", guestPath));
  }

  private send(res: ServerResponse, status: number, body: unknown) {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  }

  private ok(res: ServerResponse, data: unknown, status = 200) {
    this.send(res, status, { success: true, data });
  }

  private err(res: ServerResponse, status: number, error: string) {
    this.send(res, status, { success: false, error });
  }

  private view(b: Box) {
    return {
      box_id: b.box_id,
      name: b.name,
      status: b.status,
      language: null,
      image: "emulated",
      memory_mib: 1024,
      workdir: "/workspace",
      created_at: b.created_at,
      started_at: b.created_at,
      last_used_at: b.last_used_at,
      stopped_at: null,
      idle_stop_at: null,
    };
  }

  /** Maps every /workspace path in a command or path to the box's directory. */
  private map(b: Box, s: string) {
    return s.replace(/(^|[\s'"=(:])\/workspace(?=[/\s'"]|$)/g, `$1${b.root}/workspace`);
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url || "/", "http://x");
    const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    this.log.push(`${req.method} ${url.pathname}`);

    if (url.pathname === "/health") return this.send(res, 200, { status: "ok" });
    if (req.headers.authorization !== `Bearer ${this.opts.apiKey}`) return this.err(res, 401, "Invalid API key");
    if (parts[0] !== "api" || parts[1] !== "boxes") return this.err(res, 404, "Not found");

    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
    const id = parts[2];
    const action = parts[3];

    if (!id && req.method === "GET") return this.ok(res, [...this.boxes.values()].map((b) => this.view(b)));
    if (!id && req.method === "POST") {
      if (body.box_id) {
        const b = this.boxes.get(body.box_id);
        if (!b) return this.err(res, 404, `No such box: ${body.box_id}`);
        b.status = "running";
        b.last_used_at = new Date().toISOString();
        return this.ok(res, this.view(b));
      }
      if (this.failCreateStatus) return this.err(res, this.failCreateStatus, "Service unavailable. Maximum concurrent boxes reached.");
      const box_id = `box_${++this.n}_${Math.random().toString(36).slice(2, 8)}`;
      const root = join(this.base, box_id);
      mkdirSync(join(root, "workspace"), { recursive: true });
      mkdirSync(join(root, "home"), { recursive: true });
      for (const [rel, src] of Object.entries(this.opts.seedHome || {})) {
        if (existsSync(src)) cpSync(src, join(root, "home", rel), { recursive: true });
      }
      const now = new Date().toISOString();
      const b: Box = { box_id, name: body.name ?? null, status: "running", root, created_at: now, last_used_at: now };
      this.boxes.set(box_id, b);
      return this.ok(res, this.view(b), 201);
    }

    const b = id ? this.boxes.get(id) : undefined;
    if (!b) return this.err(res, 404, `No such box: ${id}`);
    b.last_used_at = new Date().toISOString();

    if (req.method === "GET" && !action) return this.ok(res, this.view(b));
    if (req.method === "DELETE" && !action) {
      this.boxes.delete(b.box_id);
      rmSync(b.root, { recursive: true, force: true });
      return this.ok(res, { box_id: b.box_id, status: "removed" });
    }
    if (req.method === "POST" && action === "stop") {
      b.status = "stopped";
      return this.ok(res, this.view(b));
    }
    if (req.method === "PUT" && action === "files") {
      if (!body.path || typeof body.content !== "string") return this.err(res, 400, "path and content are required");
      const data = body.encoding === "base64" ? Buffer.from(body.content, "base64") : Buffer.from(body.content, "utf8");
      if (data.length > MAX_WRITE_BYTES) return this.err(res, 413, `File too large: ${data.length} bytes (limit ${MAX_WRITE_BYTES})`);
      b.status = "running";
      const target = join(b.root, posix.resolve("/workspace", body.path));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, data);
      return this.ok(res, { box_id: b.box_id, path: posix.resolve("/workspace", body.path), size: data.length });
    }
    if (req.method === "GET" && action === "files") {
      const target = join(b.root, posix.resolve("/workspace", String(url.searchParams.get("path") || "")));
      if (!existsSync(target)) return this.err(res, 404, "No such file");
      return this.ok(res, { box_id: b.box_id, content: readFileSync(target).toString("base64"), encoding: "base64", truncated: false });
    }
    if (req.method === "POST" && action === "exec") {
      if (typeof body.command !== "string" || !body.command) return this.err(res, 400, "command is required");
      b.status = "running";
      const timeout = Math.min(Math.max(1, Math.round(body.timeout ?? 120)), this.opts.maxExecSeconds ?? 600);
      return this.ok(res, await this.exec(b, this.map(b, body.command), timeout));
    }
    return this.err(res, 404, "Not found");
  }

  private exec(b: Box, command: string, timeoutSec: number) {
    const started = Date.now();
    return new Promise((resolve) => {
      const child = spawn("sh", ["-c", command], {
        cwd: join(b.root, "workspace"),
        env: { ...(this.opts.extraEnv || {}), HOME: join(b.root, "home"), PATH: this.opts.path || "/usr/local/bin:/usr/bin:/bin", LANG: "C.UTF-8" } as unknown as NodeJS.ProcessEnv,
        detached: true,
      });
      let stdout = "";
      let stderr = "";
      child.stdout!.on("data", (d) => (stdout += d));
      child.stderr!.on("data", (d) => (stderr += d));
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        try {
          process.kill(-child.pid!, "SIGKILL");
        } catch {}
      }, timeoutSec * 1000);
      child.on("close", (code) => {
        clearTimeout(timer);
        const keep = (t: string) => (t.length <= MAX_OUTPUT_CHARS ? { t, cut: false } : { t: `[... output cut]\n${t.slice(-MAX_OUTPUT_CHARS)}`, cut: true });
        const o = keep(stdout);
        const e = keep(timedOut ? `${stderr}Stopped after ${timeoutSec} s (the command's timeout).` : stderr);
        resolve({
          box_id: b.box_id,
          exit_code: timedOut ? 124 : (code ?? -1),
          stdout: o.t,
          stderr: e.t,
          duration_ms: Date.now() - started,
          timed_out: timedOut,
          truncated: o.cut || e.cut,
        });
      });
    });
  }
}
