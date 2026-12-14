import { appendFileSync, mkdirSync, statSync, renameSync } from "node:fs";
import { dirname } from "node:path";
import { paths } from "./config";

let toFile = false;
export function logToFile(on: boolean) {
  toFile = on;
}

const recent: string[] = [];
export function recentLog(): string[] {
  return recent.slice(-200);
}

export function log(level: "info" | "warn" | "error", message: string) {
  const line = `${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} ${message}`;
  recent.push(line);
  if (recent.length > 500) recent.splice(0, recent.length - 500);
  if (level === "error") console.error(line);
  else console.log(line);
  if (!toFile) return;
  try {
    mkdirSync(dirname(paths.log), { recursive: true });
    try {
      if (statSync(paths.log).size > 5_000_000) renameSync(paths.log, `${paths.log}.1`);
    } catch {
      /* no log yet */
    }
    appendFileSync(paths.log, line + "\n");
  } catch {
    /* logging must never crash the agent */
  }
}
