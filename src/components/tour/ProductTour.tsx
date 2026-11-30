"use client";

import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { X } from "lucide-react";
import { useTour } from "@/contexts/TourContext";
import { TOUR_STEPS, type TourStep } from "@/components/tour/tourSteps";
import { useSidebar } from "@/components/ui/sidebar";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const PAD = 8;

interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

function waitForTarget(selector: string, timeoutMs = 4000): Promise<Element | null> {
  return new Promise((resolve) => {
    const existing = document.querySelector(selector);
    if (existing) {
      resolve(existing);
      return;
    }
    const started = Date.now();
    const obs = new MutationObserver(() => {
      const el = document.querySelector(selector);
      if (el) {
        obs.disconnect();
        resolve(el);
      } else if (Date.now() - started > timeoutMs) {
        obs.disconnect();
        resolve(null);
      }
    });
    obs.observe(document.body, { childList: true, subtree: true });
    window.setTimeout(() => {
      obs.disconnect();
      resolve(document.querySelector(selector));
    }, timeoutMs);
  });
}

function computeTooltipStyle(rect: Rect, placement: TourStep["placement"], cardW: number, cardH: number) {
  const gap = 12;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let top = rect.top + rect.height + gap;
  let left = rect.left + rect.width / 2 - cardW / 2;

  const place = placement ?? "auto";
  if (place === "top") top = rect.top - cardH - gap;
  if (place === "bottom") top = rect.top + rect.height + gap;
  if (place === "left") {
    top = rect.top + rect.height / 2 - cardH / 2;
    left = rect.left - cardW - gap;
  }
  if (place === "right") {
    top = rect.top + rect.height / 2 - cardH / 2;
    left = rect.left + rect.width + gap;
  }
  if (place === "auto") {
    const spaceBelow = vh - (rect.top + rect.height);
    top = spaceBelow >= cardH + gap ? rect.top + rect.height + gap : rect.top - cardH - gap;
  }

  left = Math.min(Math.max(12, left), vw - cardW - 12);
  top = Math.min(Math.max(12, top), vh - cardH - 12);
  return { top, left };
}

export function ProductTour() {
  const { active, stepIndex, stepCount, next, prev, endTour } = useTour();
  const router = useRouter();
  const pathname = usePathname();
  const { isMobile, setOpenMobile, setOpen, state } = useSidebar();
  const [rect, setRect] = useState<Rect | null>(null);
  const [ready, setReady] = useState(false);

  const step = TOUR_STEPS[stepIndex];

  const ensureSidebar = useCallback(() => {
    if (!step?.sidebar) return;
    // Mobile sheet is z-50 and would cover the tour overlay — highlight the menu trigger instead.
    if (isMobile) {
      setOpenMobile(false);
      return;
    }
    if (state === "collapsed") setOpen(true);
  }, [step?.sidebar, isMobile, setOpenMobile, setOpen, state]);

  const resolveTarget = useCallback(() => {
    if (!step) return null;
    if (isMobile && step.sidebar) {
      return (
        document.querySelector('[data-tour="tour-menu"]') ??
        document.querySelector(`[data-tour="${step.target}"]`)
      );
    }
    return (
      document.querySelector(`[data-tour="${step.target}"]`) ??
      (step.fallbackTarget
        ? document.querySelector(`[data-tour="${step.fallbackTarget}"]`)
        : null)
    );
  }, [step, isMobile]);

  const measure = useCallback(() => {
    const el = resolveTarget();
    if (!el) {
      setRect(null);
      return;
    }
    el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
    const r = el.getBoundingClientRect();
    setRect({
      top: r.top - PAD,
      left: r.left - PAD,
      width: r.width + PAD * 2,
      height: r.height + PAD * 2,
    });
  }, [resolveTarget]);

  useEffect(() => {
    if (!active || !step) return;
    let cancelled = false;
    setReady(false);
    setRect(null);

    (async () => {
      ensureSidebar();
      if (step.path && pathname !== step.path) {
        router.push(step.path);
      }
      // Allow route transition to paint
      await new Promise((r) => window.setTimeout(r, step.path && pathname !== step.path ? 280 : 60));
      if (cancelled) return;
      ensureSidebar();
      const primarySelector =
        isMobile && step.sidebar ? '[data-tour="tour-menu"]' : `[data-tour="${step.target}"]`;
      await waitForTarget(primarySelector);
      if (!resolveTarget() && step.fallbackTarget) {
        await waitForTarget(`[data-tour="${step.fallbackTarget}"]`, 1500);
      }
      if (cancelled) return;
      await new Promise((r) => window.setTimeout(r, 40));
      if (cancelled) return;
      measure();
      setReady(true);
    })();

    return () => {
      cancelled = true;
    };
  }, [active, step, stepIndex, pathname, router, ensureSidebar, measure, resolveTarget, isMobile]);

  useLayoutEffect(() => {
    if (!active || !ready) return;
    measure();
    const onResize = () => measure();
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onResize, true);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onResize, true);
    };
  }, [active, ready, measure, stepIndex]);

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        endTour();
      } else if (e.key === "ArrowRight" || e.key === "Enter") {
        e.preventDefault();
        next();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        prev();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, next, prev, endTour]);

  if (!active || !step) return null;

  const isLast = stepIndex >= stepCount - 1;
  const cardW = Math.min(360, typeof window !== "undefined" ? window.innerWidth - 24 : 360);
  const cardH = 200;
  const tip =
    rect && typeof window !== "undefined"
      ? computeTooltipStyle(rect, step.placement, cardW, cardH)
      : { top: 80, left: 24 };

  return (
    <div className="fixed inset-0 z-[100]" role="dialog" aria-modal="true" aria-label="Product tour">
      {/* Full dim when target missing; otherwise spotlight via box-shadow hole */}
      {!rect && <div className="absolute inset-0 bg-black/70" aria-hidden />}
      {rect && (
        <div
          className="pointer-events-none absolute rounded-lg ring-2 ring-primary transition-all duration-200"
          style={{
            top: rect.top,
            left: rect.left,
            width: rect.width,
            height: rect.height,
            boxShadow: "0 0 0 9999px hsl(0 0% 0% / 0.72), 0 0 0 4px hsl(var(--primary) / 0.3)",
          }}
          aria-hidden
        />
      )}

      <div
        className={cn(
          "absolute z-10 w-[min(360px,calc(100vw-24px))] rounded-xl border border-border bg-card p-4 text-card-foreground shadow-xl",
        )}
        style={{ top: tip.top, left: tip.left }}
      >
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
              Step {stepIndex + 1} of {stepCount}
            </p>
            <h2 className="mt-1 font-display text-base font-bold text-foreground">{step.title}</h2>
          </div>
          <button
            type="button"
            onClick={endTour}
            className="inline-flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="Close tour"
          >
            <X className="size-4" />
          </button>
        </div>
        <p className="mb-4 text-sm leading-relaxed text-muted-foreground">{step.body}</p>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={endTour} className="min-h-11 md:min-h-9">
            Skip
          </Button>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={prev}
              disabled={stepIndex === 0}
              className="min-h-11 md:min-h-9"
            >
              Back
            </Button>
            <Button type="button" size="sm" onClick={next} className="min-h-11 md:min-h-9">
              {isLast ? "Finish" : "Next"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
