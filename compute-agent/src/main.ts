#!/usr/bin/env bun
import { arch, hostname, platform } from "node:os";
import { existsSync, rmSync, statSync } from "node:fs";
import { resolve } from "node:path";
import * as api from "./api";
import { ComputeAgent } from "./agent";
import { detectAll, chooseBackend } from "./backends";
import { loadConfig, loadSecrets, newLocalTokens, paths, removeSecret, saveConfig, setSecret, type AgentConfig, type BackendChoice } from "./config";
import { log, logToFile } from "./log";
import { VERSION } from "./protocol";
import { installService, uninstallService } from "./service";
import { openUrl, startTray } from "./tray";
import { startUi } from "./ui";

const HELP = `ChainRivals Compute agent ${VERSION}
Runs ChainRivals sandboxes, watchers and agent tasks in a VM on this machine.

  chainrivals-agent pair <CODE> --server <URL>   Pair with your workspace (code from ChainRivals → Compute)
      [--name NAME] [--server-mode] [--backend auto|wsl2|lima|docker] [--no-service] [--no-tray]
      [--pool-token TOKEN]                       Hosted pool machines (operators only) instead of a code
  chainrivals-agent run [--tray|--no-tray] [--no-ui]   Run in the foreground (the service runs this)
  chainrivals-agent status                       Pairing, VM and service status
  chainrivals-agent doctor                       Which VM backends this machine supports
  chainrivals-agent ui                           Open the local dashboard (approvals, jobs, logs)
  chainrivals-agent approve <JOB> | deny <JOB>   Answer an agent task waiting on this machine
  chainrivals-agent vm reset                     Delete the VM (recreated on next start)
  chainrivals-agent secrets set NAME [VALUE]     Store a secret on this machine (value from stdin if omitted)
  chainrivals-agent secrets list | rm NAME       Secrets never leave this machine; jobs reference them by name
  chainrivals-agent shares add NAME PATH         Let jobs read a folder (copied into their sandbox)
  chainrivals-agent shares list | rm NAME
  chainrivals-agent config set KEY VALUE         backend, vmCpus, vmMemoryGiB, autoApproveAgentTasks, …
  chainrivals-agent service install|uninstall    Start automatically at login / boot
  chainrivals-agent unpair                       Forget the pairing on this machine
`;

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(`--${name}`);
  if (i >= 0 && args[i + 1] && !args[i + 1].startsWith("--")) return args[i + 1];
  const eq = args.find((a) => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : undefined;
}
const has = (args: string[], name: string) => args.includes(`--${name}`);

function requireConfig(): AgentConfig {
  const cfg = loadConfig();
  if (!cfg) {
    console.error("This machine is not paired. In ChainRivals open Compute → Pair a machine, then run:\n  chainrivals-agent pair <CODE> --server <URL>");
    process.exit(2);
  }
  return cfg;
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8").replace(/\r?\n$/, "");
}

async function localUi(cfg: AgentConfig, path: string, body?: unknown) {
  const res = await fetch(`http://127.0.0.1:${cfg.uiPort}${path}`, {
    method: body ? "POST" : "GET",
    headers: { "x-ui-token": cfg.uiToken, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(5000),
  }).catch(() => null);
  if (!res) throw new Error("The agent is not running on this machine (start it with `chainrivals-agent run` or install the service).");
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

async function cmdPair(args: string[]) {
  const code = args.find((a) => !a.startsWith("--") && /^[A-Za-z0-9-]{8,9}$/.test(a));
  const poolToken = flag(args, "pool-token");
  const server = (flag(args, "server") || process.env.CHAINRIVALS_SERVER || "").replace(/\/+$/, "");
  if (!server) throw new Error("Pass --server <URL> (the ChainRivals address shown with your pairing code).");
  if (!code && !poolToken) throw new Error("Pass the pairing code from ChainRivals → Compute → Pair a machine.");
  const existing = loadConfig();
  if (existing && !existing.removedAt && !has(args, "force")) throw new Error(`Already paired as “${existing.name}” with ${existing.server}. Run \`chainrivals-agent unpair\` first or add --force.`);
  const kind = poolToken ? "hosted" : has(args, "server-mode") ? "server" : "desktop";
  const name = flag(args, "name") || hostname();
  const reg = await api.register(server, { code, poolToken, name, kind, platform: platform(), arch: arch(), hostname: hostname() });
  const backend = (flag(args, "backend") || "auto") as BackendChoice;
  const cfg: AgentConfig = {
    server,
    agentId: reg.agentId,
    token: reg.token,
    orgId: reg.orgId,
    kind: reg.kind,
    name,
    backend,
    ...newLocalTokens(),
    runnerPort: Number(flag(args, "runner-port")) || 18787,
    uiPort: Number(flag(args, "ui-port")) || 17781,
    shares: existing?.shares || {},
  };
  saveConfig(cfg);
  console.log(`Paired “${name}” with ${server} (${reg.kind}). Machine id ${reg.agentId}.`);
  if (!has(args, "no-service")) {
    try {
      console.log(await installService({ tray: kind === "desktop" && !has(args, "no-tray") }));
    } catch (e) {
      console.log(`Could not install the background service (${(e as Error).message}). Start it yourself with: chainrivals-agent run`);
    }
  } else {
    console.log("Start it with: chainrivals-agent run");
  }
}

async function cmdRun(args: string[]) {
  const cfg = requireConfig();
  logToFile(true);
  const agent = new ComputeAgent(cfg);
  let quitting = false;
  const quit = async () => {
    if (quitting) return;
    quitting = true;
    log("info", "Shutting down…");
    await agent.stop();
    process.exit(0);
  };
  process.on("SIGINT", quit);
  process.on("SIGTERM", quit);
  let dashboard = "";
  if (!has(args, "no-ui")) {
    try {
      const ui = await startUi(agent);
      dashboard = ui.url;
      log("info", `Dashboard: ${ui.url.replace(/t=.*/, "t=…")} (open with \`chainrivals-agent ui\`)`);
    } catch (e) {
      log("warn", `Dashboard not started: ${(e as Error).message}`);
    }
  }
  const wantTray = has(args, "tray") || (!has(args, "no-tray") && cfg.kind === "desktop");
  if (wantTray && dashboard) {
    // The tray is a convenience: if it can't start, the agent keeps running without it.
    const ok = await startTray(agent, dashboard, () => void quit()).catch((e) => {
      log("warn", `Tray failed: ${(e as Error).message}`);
      return false;
    });
    if (!ok) log("info", "No tray icon (no desktop session); the dashboard still works.");
  }
  log("info", `ChainRivals Compute agent ${VERSION} · ${cfg.name} → ${cfg.server}`);
  await agent.run();
  if (agent.state === "unpaired") {
    saveConfig({ ...cfg, removedAt: new Date().toISOString() });
    process.exit(3);
  }
}

async function cmdStatus() {
  const cfg = loadConfig();
  if (!cfg) return console.log("Not paired.");
  if (cfg.removedAt) {
    console.log(`Removed: ${cfg.name} was removed in ChainRivals (${cfg.removedAt}). Its VM was shut down.\nPair again with: chainrivals-agent pair <code> --server ${cfg.server}`);
    return;
  }
  console.log(`Paired: ${cfg.name} (${cfg.kind}) → ${cfg.server}\nMachine id: ${cfg.agentId}\nBackend: ${cfg.backend}\nConfig: ${paths.config}`);
  try {
    const s = await localUi(cfg, "/api/state");
    console.log(`Agent: ${s.state}${s.localPaused ? " (paused here)" : ""} — ${s.message}\nRunning: ${s.running.length} · waiting for approval: ${s.approvals.length}`);
  } catch (e) {
    console.log(`Agent: not running (${(e as Error).message})`);
  }
}

async function cmdDoctor() {
  const cfg = loadConfig();
  const found = await detectAll();
  console.log("VM backends on this machine:");
  for (const { info } of found) console.log(`  ${info.available ? "✓" : "✗"} ${info.id.padEnd(8)} ${info.isolation.padEnd(9)} ${info.note || ""}`);
  const pick = chooseBackend(cfg?.backend || "auto", found, { kind: cfg?.kind || "desktop", allowUnsafeProcessBackend: cfg?.allowUnsafeProcessBackend });
  console.log("error" in pick ? `\n${pick.error}` : `\nWill use: ${pick.info.id}`);
}

async function main() {
  const [cmd = "help", ...args] = process.argv.slice(2);
  switch (cmd) {
    case "pair":
      return cmdPair(args);
    case "run":
      return cmdRun(args);
    case "status":
      return cmdStatus();
    case "doctor":
      return cmdDoctor();
    case "ui": {
      const cfg = requireConfig();
      const url = `http://127.0.0.1:${cfg.uiPort}/?t=${cfg.uiToken}`;
      console.log(url);
      if (!has(args, "print")) openUrl(url);
      return;
    }
    case "approve":
    case "deny": {
      const cfg = requireConfig();
      if (!args[0]) throw new Error(`Usage: chainrivals-agent ${cmd} <JOB_ID>`);
      await localUi(cfg, `/api/${cmd}`, { jobId: args[0] });
      return console.log(cmd === "approve" ? "Approved." : "Denied.");
    }
    case "vm": {
      const cfg = requireConfig();
      const found = await detectAll(cfg.agentId);
      const pick = chooseBackend(cfg.backend, found, cfg);
      if ("error" in pick) throw new Error(pick.error);
      if (args[0] === "reset") {
        await pick.backend.reset();
        return console.log(`Deleted the ${pick.info.id} VM. It is recreated the next time the agent starts.`);
      }
      if (args[0] === "stop") return void (await pick.backend.stop());
      return console.log(`${pick.info.id}: ${pick.info.note || ""}`);
    }
    case "secrets": {
      if (args[0] === "set") {
        const name = args[1];
        const value = args[2] ?? (await readStdin());
        if (!name || !value) throw new Error("Usage: chainrivals-agent secrets set NAME [VALUE]   (or pipe the value on stdin)");
        setSecret(name, value);
        return console.log(`Stored ${name} on this machine.`);
      }
      if (args[0] === "rm") return console.log(removeSecret(args[1] || "") ? "Removed." : "No such secret.");
      const names = Object.keys(loadSecrets());
      return console.log(names.length ? names.join("\n") : "No secrets stored.");
    }
    case "shares": {
      const cfg = requireConfig();
      if (args[0] === "add") {
        const [name, dir] = [args[1], args[2]];
        if (!name || !/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name) || !dir) throw new Error("Usage: chainrivals-agent shares add NAME PATH");
        const full = resolve(dir);
        if (!existsSync(full) || !statSync(full).isDirectory()) throw new Error(`${full} is not a folder.`);
        cfg.shares = { ...cfg.shares, [name]: full };
        saveConfig(cfg);
        return console.log(`Jobs that ask for “${name}” get a copy of ${full} (text files, no .git/node_modules). Restart the agent to apply.`);
      }
      if (args[0] === "rm") {
        const { [args[1] || ""]: gone, ...rest } = cfg.shares;
        cfg.shares = rest;
        saveConfig(cfg);
        return console.log(gone ? "Removed." : "No such share.");
      }
      const entries = Object.entries(cfg.shares);
      return console.log(entries.length ? entries.map(([n, p]) => `${n}\t${p}`).join("\n") : "No shared folders.");
    }
    case "config": {
      const cfg = requireConfig();
      if (args[0] === "set") {
        const [key, raw] = [args[1], args[2]];
        const allowed = ["backend", "vmCpus", "vmMemoryGiB", "autoApproveAgentTasks", "allowSecretsForAgentTasks", "allowUnsafeProcessBackend", "runnerPort", "uiPort", "name", "runnerImage"];
        if (!allowed.includes(key)) throw new Error(`Settable keys: ${allowed.join(", ")}`);
        const value = raw === "true" ? true : raw === "false" ? false : /^\d+$/.test(raw || "") ? Number(raw) : raw;
        (cfg as any)[key] = value;
        saveConfig(cfg);
        return console.log(`${key} = ${JSON.stringify(value)} (restart the agent to apply)`);
      }
      const { token, runnerToken, uiToken, ...safe } = cfg;
      void token;
      void runnerToken;
      void uiToken;
      return console.log(JSON.stringify(safe, null, 2));
    }
    case "service":
      if (args[0] === "uninstall") return console.log(await uninstallService());
      requireConfig();
      return console.log(await installService({ tray: !has(args, "no-tray") && loadConfig()?.kind === "desktop" }));
    case "unpair":
      await uninstallService().catch(() => undefined);
      rmSync(paths.config, { force: true });
      return console.log("Unpaired. Remove the machine in ChainRivals → Compute too, so its token is revoked.");
    case "version":
    case "--version":
      return console.log(VERSION);
    default:
      return console.log(HELP);
  }
}

main().catch((e) => {
  console.error(`Error: ${(e as Error).message}`);
  process.exit(1);
});
