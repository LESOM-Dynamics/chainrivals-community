"use client";

import { Compass } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Logo } from "@/components/Logo";
import { Button } from "@/components/ui/button";

interface HelpDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onStartTour?: () => void;
}

const SECTIONS = [
  {
    title: "Check Contract",
    desc: "Enter a verified contract address to run an AI-powered security audit. Select a chain first, then paste the address. Results show risk score, issues, positives, and source code.",
  },
  {
    title: "Threat Monitor",
    desc: "View simulated live threat alerts across protocols and chains. Filter by severity and attack type. Click an alert for AI rapid-response analysis.",
  },
  {
    title: "Exploit Intel",
    desc: "Browse the exploit database, search by protocol or attack type, and fetch the latest exploits. Select an entry for deep technical analysis.",
  },
  {
    title: "Security Lab",
    desc: "Step 1: run an evidence-backed risk review for a contract and risk class. Step 2 (EVM only): validate a selected risk on a disposable mainnet fork — never on live mainnet.",
  },
  {
    title: "Leaderboard & History",
    desc: "Leaderboard shows your top-scored contracts. History lists recent scans. Both sync from local storage.",
  },
];

export function HelpDialog({ open, onOpenChange, onStartTour }: HelpDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto border-border bg-card text-card-foreground sm:max-w-lg">
        <DialogHeader>
          <div className="mb-2">
            <Logo size={36} showWordmark />
          </div>
          <DialogTitle className="font-display text-xl font-bold">
            Platform Guide
          </DialogTitle>
        </DialogHeader>

        {onStartTour && (
          <div className="rounded-lg border border-primary/25 bg-primary/5 p-4">
            <p className="mb-3 text-sm leading-relaxed text-muted-foreground">
              Prefer a walkthrough? Take a guided tour of Scan, Intelligence, Lab, Records, and Platform.
            </p>
            <Button
              type="button"
              className="min-h-11 w-full sm:w-auto"
              onClick={() => onStartTour()}
            >
              <Compass className="size-4" aria-hidden />
              Take a tour
            </Button>
          </div>
        )}

        <div className="space-y-5 text-sm">
          {SECTIONS.map((s) => (
            <div key={s.title}>
              <h3 className="mb-1 font-display font-bold text-foreground">
                {s.title}
              </h3>
              <p className="leading-relaxed text-muted-foreground">{s.desc}</p>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
