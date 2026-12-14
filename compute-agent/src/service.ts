import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { run } from "./backends/common";
import { paths } from "./config";

const LABEL = "xyz.chainrivals.agent";
const TASK = "ChainRivals Compute Agent";

/** Absolute path of this program (the compiled agent), plus args to start it as a service. */
function selfCommand(): { exe: string; args: string[] } {
  const exe = process.execPath;
  const compiled = !/(^|[\\/])(bun|node)(\.exe)?$/i.test(exe);
  return compiled ? { exe, args: ["run"] } : { exe, args: [process.argv[1], "run"] };
}

export async function installService(opts: { tray: boolean; system?: boolean }): Promise<string> {
  const { exe, args } = selfCommand();
  const runArgs = [...args, ...(opts.tray ? ["--tray"] : ["--no-tray"])];
  if (process.platform === "win32") {
    // A per-user logon task: the agent runs in the user's session so the tray icon and WSL work.
    const tr = `"${exe}" ${runArgs.map((a) => (a.includes(" ") ? `"${a}"` : a)).join(" ")}`;
    const r = await run("schtasks.exe", ["/Create", "/F", "/TN", TASK, "/SC", "ONLOGON", "/RL", "LIMITED", "/TR", tr], { timeoutMs: 30_000 });
    if (r.code !== 0) throw new Error(`schtasks failed: ${(r.stderr || r.stdout).trim()}`);
    await run("schtasks.exe", ["/Run", "/TN", TASK], { timeoutMs: 30_000 });
    return `Installed the Windows logon task “${TASK}” and started it.`;
  }
  if (process.platform === "darwin") {
    const dir = join(homedir(), "Library", "LaunchAgents");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${LABEL}.plist`);
    const argXml = [exe, ...runArgs].map((a) => `    <string>${a.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</string>`).join("\n");
    writeFileSync(
      file,
      `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array>
${argXml}
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
  <key>StandardOutPath</key><string>${paths.home}/service.out.log</string>
  <key>StandardErrorPath</key><string>${paths.home}/service.err.log</string>
</dict></plist>
`,
    );
    await run("launchctl", ["unload", file]);
    const r = await run("launchctl", ["load", "-w", file]);
    if (r.code !== 0) throw new Error(`launchctl failed: ${(r.stderr || r.stdout).trim()}`);
    return `Installed the launch agent ${file} and started it.`;
  }
  // Linux: a systemd user service on desktops, a system service on servers (when root).
  const system = opts.system ?? (typeof process.getuid === "function" && process.getuid() === 0);
  const dir = system ? "/etc/systemd/system" : join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "systemd", "user");
  mkdirSync(dir, { recursive: true });
  const unit = join(dir, "chainrivals-agent.service");
  writeFileSync(
    unit,
    `[Unit]
Description=ChainRivals Compute agent
After=network-online.target docker.service
Wants=network-online.target

[Service]
ExecStart=${[exe, ...runArgs].map((a) => (a.includes(" ") ? `"${a}"` : a)).join(" ")}
Environment=CHAINRIVALS_AGENT_HOME=${paths.home}
Restart=always
RestartSec=5

[Install]
WantedBy=${system ? "multi-user.target" : "default.target"}
`,
  );
  const ctl = system ? ["systemctl"] : ["systemctl", "--user"];
  await run(ctl[0], [...ctl.slice(1), "daemon-reload"]);
  const r = await run(ctl[0], [...ctl.slice(1), "enable", "--now", "chainrivals-agent.service"]);
  if (r.code !== 0) throw new Error(`systemctl failed: ${(r.stderr || r.stdout).trim()}`);
  if (!system) await run("loginctl", ["enable-linger"]); // keep running after logout
  return `Installed ${unit} and started it.`;
}

export async function uninstallService(): Promise<string> {
  if (process.platform === "win32") {
    await run("schtasks.exe", ["/End", "/TN", TASK]);
    const r = await run("schtasks.exe", ["/Delete", "/F", "/TN", TASK]);
    return r.code === 0 ? "Removed the logon task." : "No logon task was installed.";
  }
  if (process.platform === "darwin") {
    const file = join(homedir(), "Library", "LaunchAgents", `${LABEL}.plist`);
    if (!existsSync(file)) return "No launch agent was installed.";
    await run("launchctl", ["unload", file]);
    rmSync(file, { force: true });
    return "Removed the launch agent.";
  }
  for (const [ctl, dir] of [
    [["systemctl", "--user"], join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "systemd", "user")],
    [["systemctl"], "/etc/systemd/system"],
  ] as const) {
    const unit = join(dir, "chainrivals-agent.service");
    if (!existsSync(unit)) continue;
    await run(ctl[0], [...ctl.slice(1), "disable", "--now", "chainrivals-agent.service"]);
    rmSync(unit, { force: true });
    await run(ctl[0], [...ctl.slice(1), "daemon-reload"]);
    return `Removed ${unit}.`;
  }
  return "No service was installed.";
}
