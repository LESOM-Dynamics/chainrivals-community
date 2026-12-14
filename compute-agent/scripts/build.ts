/**
 * Cross-compile the agent into single-file executables (Bun), one per OS/CPU, into dist/.
 * Each binary embeds the ChainRivals Runner, the VM setup script, the tray helper for its OS and the icons.
 *   bun scripts/build.ts            all targets
 *   bun scripts/build.ts linux-x64  one target
 */
import { $ } from "bun";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const gen = join(root, "src", "generated", "trayBin.ts");
const original = readFileSync(gen, "utf8");
const targets: Record<string, { bun: string; tray: string; out: string }> = {
  "windows-x64": { bun: "bun-windows-x64", tray: "tray_windows_release.exe", out: "chainrivals-agent-windows-x64.exe" },
  "macos-arm64": { bun: "bun-darwin-arm64", tray: "tray_darwin_release", out: "chainrivals-agent-macos-arm64" },
  "macos-x64": { bun: "bun-darwin-x64", tray: "tray_darwin_release", out: "chainrivals-agent-macos-x64" },
  "linux-x64": { bun: "bun-linux-x64", tray: "tray_linux_release", out: "chainrivals-agent-linux-x64" },
  "linux-arm64": { bun: "bun-linux-arm64", tray: "tray_linux_release", out: "chainrivals-agent-linux-arm64" },
};
const wanted = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(targets);
mkdirSync(join(root, "dist"), { recursive: true });
try {
  for (const name of wanted) {
    const t = targets[name];
    if (!t) throw new Error(`Unknown target ${name}. Known: ${Object.keys(targets).join(", ")}`);
    writeFileSync(gen, `// generated for ${name} by scripts/build.ts\nimport bin from "../../node_modules/systray2/traybin/${t.tray}" with { type: "file" };\nexport const trayBinPath: string | null = bin;\n`);
    const out = join(root, "dist", t.out);
    console.log(`→ ${name}`);
    await $`bun build ${join(root, "src", "main.ts")} --compile --minify --target=${t.bun} --outfile ${out}`.cwd(root).quiet();
  }
} finally {
  writeFileSync(gen, original);
}
await $`cd ${join(root, "dist")} && sha256sum chainrivals-agent-* > SHA256SUMS`.nothrow();
console.log("done");
