import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

export type BackendChoice = "auto" | "wsl2" | "lima" | "docker" | "process";

export interface AgentConfig {
  /** ChainRivals URL, e.g. https://app.chainrivals.xyz */
  server: string;
  /** Set when ChainRivals reported this machine removed; pairing again clears it. */
  removedAt?: string;
  agentId: string;
  token: string;
  orgId: string | null;
  kind: "desktop" | "server" | "hosted";
  name: string;
  backend: BackendChoice;
  /** Token the agent uses to talk to the runner inside its VM (never leaves the machine). */
  runnerToken: string;
  runnerPort: number;
  uiPort: number;
  /** Token for the local dashboard (http://127.0.0.1:<uiPort>/?t=…). */
  uiToken: string;
  /** Folders the owner allows jobs to read: name -> absolute path. */
  shares: Record<string, string>;
  /** Run the `process` backend (no VM). Only for development. */
  allowUnsafeProcessBackend?: boolean;
  /** Approve agent tasks without asking (servers you trust only). */
  autoApproveAgentTasks?: boolean;
  /** Let agent tasks that were not approved here read local secrets (off by default). */
  allowSecretsForAgentTasks?: boolean;
  /** Docker backend: use this published runner image instead of building one locally. */
  runnerImage?: string;
  /** VM sizing. */
  vmCpus?: number;
  vmMemoryGiB?: number;
}

export function agentHome(): string {
  if (process.env.CHAINRIVALS_AGENT_HOME) return process.env.CHAINRIVALS_AGENT_HOME;
  const p = platform();
  if (p === "win32") return join(process.env.APPDATA || join(homedir(), "AppData", "Roaming"), "ChainRivals", "Agent");
  if (p === "darwin") return join(homedir(), "Library", "Application Support", "ChainRivals", "Agent");
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "chainrivals-agent");
}

export const paths = {
  get home() {
    return agentHome();
  },
  get config() {
    return join(agentHome(), "agent.json");
  },
  get secrets() {
    return join(agentHome(), "secrets.json");
  },
  get cache() {
    return join(agentHome(), "cache");
  },
  get log() {
    return join(agentHome(), "agent.log");
  },
  get vm() {
    return join(agentHome(), "vm");
  },
};

function ensureHome() {
  mkdirSync(agentHome(), { recursive: true, mode: 0o700 });
}

/** Write via a temp file so a crash never leaves a half-written config; 0600 where the OS supports it. */
function writePrivate(file: string, data: unknown) {
  ensureHome();
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  renameSync(tmp, file);
  try {
    chmodSync(file, 0o600);
  } catch {
    /* Windows: the profile folder's ACL protects it */
  }
}

export function loadConfig(): AgentConfig | null {
  if (!existsSync(paths.config)) return null;
  const raw = JSON.parse(readFileSync(paths.config, "utf8")) as Partial<AgentConfig>;
  if (!raw.server || !raw.token || !raw.agentId) return null;
  return {
    backend: "auto",
    runnerToken: randomBytes(24).toString("hex"),
    runnerPort: 18787,
    uiPort: 17781,
    uiToken: randomBytes(16).toString("hex"),
    shares: {},
    kind: "desktop",
    name: "My machine",
    orgId: null,
    ...raw,
  } as AgentConfig;
}

export function saveConfig(cfg: AgentConfig) {
  writePrivate(paths.config, cfg);
}

export function newLocalTokens() {
  return { runnerToken: randomBytes(24).toString("hex"), uiToken: randomBytes(16).toString("hex") };
}

/* ── local secrets: never sent to ChainRivals ─────────────────────────────── */

const SECRET_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

export function loadSecrets(): Record<string, string> {
  if (!existsSync(paths.secrets)) return {};
  try {
    return JSON.parse(readFileSync(paths.secrets, "utf8"));
  } catch {
    return {};
  }
}

export function setSecret(name: string, value: string) {
  if (!SECRET_NAME.test(name)) throw new Error("Secret names use letters, digits and underscores (e.g. MAINNET_RPC_URL).");
  const all = loadSecrets();
  all[name] = value;
  writePrivate(paths.secrets, all);
}

export function removeSecret(name: string): boolean {
  const all = loadSecrets();
  if (!(name in all)) return false;
  delete all[name];
  writePrivate(paths.secrets, all);
  return true;
}
