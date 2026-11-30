"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { TOUR_STEPS } from "@/components/tour/tourSteps";

interface TourContextValue {
  active: boolean;
  stepIndex: number;
  stepCount: number;
  startTour: () => void;
  endTour: () => void;
  next: () => void;
  prev: () => void;
  goTo: (index: number) => void;
}

const TourContext = createContext<TourContextValue | null>(null);

export function TourProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);

  const startTour = useCallback(() => {
    setStepIndex(0);
    setActive(true);
  }, []);

  const endTour = useCallback(() => {
    setActive(false);
    setStepIndex(0);
    try {
      localStorage.setItem("cr-tour-completed", "1");
    } catch {
      /* ignore */
    }
  }, []);

  const next = useCallback(() => {
    setStepIndex((i) => {
      if (i >= TOUR_STEPS.length - 1) {
        setActive(false);
        try {
          localStorage.setItem("cr-tour-completed", "1");
        } catch {
          /* ignore */
        }
        return 0;
      }
      return i + 1;
    });
  }, []);

  const prev = useCallback(() => {
    setStepIndex((i) => Math.max(0, i - 1));
  }, []);

  const goTo = useCallback((index: number) => {
    if (index < 0 || index >= TOUR_STEPS.length) return;
    setStepIndex(index);
    setActive(true);
  }, []);

  const value = useMemo(
    () => ({
      active,
      stepIndex,
      stepCount: TOUR_STEPS.length,
      startTour,
      endTour,
      next,
      prev,
      goTo,
    }),
    [active, stepIndex, startTour, endTour, next, prev, goTo],
  );

  return <TourContext.Provider value={value}>{children}</TourContext.Provider>;
}

export function useTour() {
  const ctx = useContext(TourContext);
  if (!ctx) {
    throw new Error("useTour must be used within TourProvider");
  }
  return ctx;
}
