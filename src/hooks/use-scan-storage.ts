import { useState, useEffect, useCallback } from "react";
import { sg, ss } from "@/lib/storage";

const STORAGE_KEY = "hist_v2";
const POLL_INTERVAL_MS = 15_000;

export function useScanHistory() {
  const [hist, setHist] = useState<any[]>([]);

  useEffect(() => {
    sg(STORAGE_KEY).then((v) => setHist((v as any[]) || []));
    const t = setInterval(
      () => sg(STORAGE_KEY).then((v) => setHist((v as any[]) || [])),
      POLL_INTERVAL_MS
    );
    return () => clearInterval(t);
  }, []);

  const clearHistory = useCallback(async () => {
    await ss(STORAGE_KEY, []);
    setHist([]);
  }, []);

  return { hist, clearHistory };
}
