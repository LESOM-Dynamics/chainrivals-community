import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { paths } from "./config";
import { log } from "./log";
import type { ComputeAgent } from "./agent";
import { trayBinPath } from "./generated/trayBin";
import readyPng from "./assets/tray-ready.png" with { type: "file" };
import busyPng from "./assets/tray-busy.png" with { type: "file" };
import errorPng from "./assets/tray-error.png" with { type: "file" };
import readyIco from "./assets/tray-ready.ico" with { type: "file" };
import busyIco from "./assets/tray-busy.ico" with { type: "file" };
import errorIco from "./assets/tray-error.ico" with { type: "file" };

const SYSTRAY_VERSION = "2.1.4";
const BIN = { win32: "tray_windows_release.exe", darwin: "tray_darwin_release", linux: "tray_linux_release" } as Record<string, string>;

function icon(kind: "ready" | "busy" | "error"): string {
  const win = process.platform === "win32";
  const file = { ready: win ? readyIco : readyPng, busy: win ? busyIco : busyPng, error: win ? errorIco : errorPng }[kind];
  return readFileSync(file).toString("base64");
}

/** Put the tray helper where systray2 looks for it (it is embedded in the compiled agent). */
function stageTrayBinary(): string | null {
  const name = BIN[process.platform];
  if (!name) return null;
  const dir = join(paths.cache, "tray");
  const dest = join(dir, SYSTRAY_VERSION, name);
  if (!existsSync(dest)) {
    const src = trayBinPath || join(import.meta.dir, "..", "node_modules", "systray2", "traybin", name);
    let bytes: Buffer;
    try {
      bytes = readFileSync(src); // embedded files live in the binary's virtual filesystem
    } catch {
      return null;
    }
    mkdirSync(join(dir, SYSTRAY_VERSION), { recursive: true });
    writeFileSync(dest, bytes);
    try {
      chmodSync(dest, 0o755);
    } catch {
      /* Windows */
    }
  }
  return dir;
}

export function openUrl(url: string) {
  const [cmd, args] = process.platform === "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", url]] : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  try {
    spawn(cmd, args as string[], { detached: true, stdio: "ignore", windowsHide: true }).unref();
  } catch (e) {
    log("warn", `Could not open ${url}: ${(e as Error).message}`);
  }
}

/** System tray / menu bar icon: status, approvals, pause, dashboard, quit. Optional: headless servers skip it. */
export async function startTray(agent: ComputeAgent, dashboardUrl: string, onQuit: () => void): Promise<boolean> {
  if (process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return false;
  const copyDir = stageTrayBinary();
  if (!copyDir) return false;
  let SysTray: any;
  try {
    // systray2 is CommonJS: depending on the bundler its class is .default, .default.default or .SysTray.
    const mod: any = await import("systray2");
    SysTray = [mod?.default?.default, mod?.default, mod?.SysTray, mod].find((c) => typeof c === "function");
    if (!SysTray) throw new Error("systray2 export not found");
  } catch (e) {
    log("warn", `Tray unavailable: ${(e as Error).message}`);
    return false;
  }
  const items = {
    status: { title: "Starting…", tooltip: "", enabled: false },
    approvals: { title: "No approvals waiting", tooltip: "Agent tasks waiting for you", enabled: false },
    open: { title: "Open dashboard", tooltip: "Jobs, approvals and logs", enabled: true },
    pause: { title: "Pause compute", tooltip: "Stop taking new jobs on this machine", enabled: true },
    quit: { title: "Quit ChainRivals Compute", tooltip: "Stop the agent", enabled: true },
  };
  const order = [items.status, items.approvals, items.open, items.pause, items.quit];
  let tray: any;
  try {
    tray = new SysTray({
      menu: { icon: icon("busy"), title: "", tooltip: "ChainRivals Compute", items: order },
      debug: false,
      copyDir,
    });
    await tray.ready();
  } catch (e) {
    log("warn", `Tray failed to start: ${(e as Error).message}`);
    return false;
  }
  tray.onClick((action: { item: unknown }) => {
    if (action.item === items.open || action.item === items.approvals) openUrl(dashboardUrl);
    else if (action.item === items.pause) {
      agent.localPaused = !agent.localPaused;
      render();
    } else if (action.item === items.quit) onQuit();
  });
  let lastIcon = "";
  let lastApprovals = 0;
  const render = () => {
    const s = agent.snapshot();
    const kind = s.state === "error" ? "error" : s.state === "ready" && !s.localPaused ? "ready" : "busy";
    items.status.title = s.localPaused ? "Paused on this machine" : `${s.state === "ready" ? "Ready" : s.state[0].toUpperCase() + s.state.slice(1)} · ${s.running.length} running`;
    items.approvals.title = s.approvals.length ? `${s.approvals.length} agent task${s.approvals.length > 1 ? "s" : ""} waiting — review` : "No approvals waiting";
    items.approvals.enabled = s.approvals.length > 0;
    items.pause.title = s.localPaused ? "Resume compute" : "Pause compute";
    const ic = icon(kind);
    const menu = { icon: ic, title: "", tooltip: `ChainRivals Compute — ${s.message}`.slice(0, 120), items: order };
    void tray.sendAction({ type: "update-menu", menu }).catch(() => undefined);
    if (s.approvals.length > lastApprovals) openUrl(dashboardUrl);
    lastApprovals = s.approvals.length;
    lastIcon = ic;
  };
  agent.onChange(render);
  render();
  void lastIcon;
  return true;
}
