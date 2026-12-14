import type { AgentConfig, BackendChoice } from "../config";
import type { BackendInfo } from "../protocol";
import type { Backend } from "./common";
import { dockerBackend } from "./docker";
import { limaBackend } from "./lima";
import { processBackend } from "./process";
import { wsl2Backend } from "./wsl2";

export function allBackends(agentId?: string): Backend[] {
  return [wsl2Backend(), limaBackend(), dockerBackend(agentId), processBackend()];
}

/** Preference when the owner chose "auto": a real VM first, then gVisor/containers. */
export function preferenceOrder(kind: AgentConfig["kind"], platform = process.platform): Backend["id"][] {
  if (platform === "win32") return ["wsl2", "docker"];
  if (kind === "server" || kind === "hosted") return ["lima", "docker"];
  return ["lima", "docker"];
}

export async function detectAll(agentId?: string): Promise<Array<{ backend: Backend; info: BackendInfo }>> {
  const list = allBackends(agentId);
  const infos = await Promise.all(list.map((b) => b.detect().catch((e) => ({ id: b.id, available: false, isolation: "none" as const, note: String(e?.message || e) }))));
  return list.map((backend, i) => ({ backend, info: infos[i] }));
}

/**
 * Choose the backend: the one configured, or the best available. Docker without gVisor is only
 * chosen when nothing stronger exists; the process backend only when explicitly allowed.
 */
export function chooseBackend(choice: BackendChoice, found: Array<{ backend: Backend; info: BackendInfo }>, cfg: Pick<AgentConfig, "kind" | "allowUnsafeProcessBackend">): { backend: Backend; info: BackendInfo } | { error: string } {
  if (choice === "process" && !cfg.allowUnsafeProcessBackend) return { error: "The process backend runs jobs without a VM. Enable it with `chainrivals-agent config set allowUnsafeProcessBackend true` (development only)." };
  if (choice !== "auto") {
    const f = found.find((x) => x.backend.id === choice);
    if (!f) return { error: `Unknown backend ${choice}.` };
    if (!f.info.available) return { error: `${choice} is not available here: ${f.info.note || "not installed"}` };
    return f;
  }
  for (const id of preferenceOrder(cfg.kind)) {
    const f = found.find((x) => x.backend.id === id && x.info.available);
    if (f) return f;
  }
  const hints = found.filter((x) => x.backend.id !== "process").map((x) => `${x.backend.id}: ${x.info.note || "unavailable"}`);
  return { error: `No VM backend is available on this machine. ${hints.join(" · ")}` };
}
