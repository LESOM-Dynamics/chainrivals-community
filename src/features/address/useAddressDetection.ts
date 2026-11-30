import { useCallback, useEffect, useRef, useState } from "react";
import { detectAddress, type AddressDetectionResult } from "./detectAddress";

const DEBOUNCE_MS = 300;

export function useAddressDetection(
  address: string,
  defaultRpcUrl?: string
): { meta: AddressDetectionResult | null; isDetecting: boolean } {
  const [meta, setMeta] = useState<AddressDetectionResult | null>(null);
  const [isDetecting, setIsDetecting] = useState(false);
  const timeoutRef = useRef<ReturnType<typeof setTimeout>>();
  const abortRef = useRef(false);

  const runDetection = useCallback(
    async (value: string) => {
      const trimmed = value.trim();
      if (!trimmed) {
        setMeta(null);
        return;
      }
      setIsDetecting(true);
      abortRef.current = false;
      try {
        const result = await detectAddress(trimmed, defaultRpcUrl);
        if (!abortRef.current) setMeta(result);
      } catch {
        if (!abortRef.current) {
          setMeta({
            isValid: false,
            normalized: trimmed,
            networkCandidates: [],
            detectedChainIds: [],
            type: "unknown",
            feedback: "Address detection failed. Please try again.",
            matchedEcosystems: [],
            primaryEcosystem: null,
            raw: { isValid: false, normalized: trimmed, hits: [], matchedEcosystems: [] },
          });
        }
      } finally {
        if (!abortRef.current) setIsDetecting(false);
      }
    },
    [defaultRpcUrl]
  );

  useEffect(() => {
    const trimmed = address.trim();
    if (!trimmed) {
      setMeta(null);
      setIsDetecting(false);
      return;
    }

    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    timeoutRef.current = setTimeout(() => {
      abortRef.current = false;
      runDetection(address);
    }, DEBOUNCE_MS);

    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      abortRef.current = true;
    };
  }, [address, runDetection]);

  return { meta, isDetecting };
}
