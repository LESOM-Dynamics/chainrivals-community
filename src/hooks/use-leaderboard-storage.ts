import { useState, useEffect, useCallback } from "react";
import { sg, ss } from "@/lib/storage";

const STORAGE_KEY = "lb_v2";
const POLL_INTERVAL_MS = 15_000;

export function useLeaderboard() {
  const [lb, setLB] = useState<any[]>([]);

  const refresh = useCallback(() => sg(STORAGE_KEY).then((v) => setLB((v as any[]) || [])), []);
  useEffect(() => {
    refresh();
    const t = setInterval(refresh, POLL_INTERVAL_MS);
    return () => clearInterval(t);
  }, [refresh]);

  const clearLeaderboard = useCallback(async () => {
    await ss(STORAGE_KEY, []);
    setLB([]);
  }, []);

  return { lb, clearLeaderboard };
}
