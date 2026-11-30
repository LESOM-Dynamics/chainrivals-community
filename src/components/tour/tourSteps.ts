export interface TourStep {
  id: string;
  /** `data-tour` target id */
  target: string;
  /** Used when primary target is not in the DOM */
  fallbackTarget?: string;
  title: string;
  body: string;
  /** Navigate here before highlighting (optional) */
  path?: string;
  /** Prefer opening the mobile sidebar for this step */
  sidebar?: boolean;
  placement?: "top" | "bottom" | "left" | "right" | "auto";
}

/** Ordered end-to-end product tour across Platform modules */
export const TOUR_STEPS: TourStep[] = [
  {
    id: "welcome",
    target: "tour-sidebar",
    title: "Welcome to ChainRivals",
    body: "This sidebar is your map across Scan, Intelligence, Lab, Records, and Platform. Collapse it anytime — the rail stays available.",
    path: "/",
    sidebar: true,
    placement: "right",
  },
  {
    id: "check-contract",
    target: "nav-home",
    title: "Check Contract",
    body: "Start here to audit a verified contract address or discover contracts linked to a wallet across chains.",
    path: "/",
    sidebar: true,
    placement: "right",
  },
  {
    id: "scan-input",
    target: "tour-scan",
    fallbackTarget: "page-home",
    title: "Run a scan",
    body: "Pick an ecosystem and chain, paste a contract or wallet address, then scan. Connected wallets can fill the address for you.",
    path: "/",
    placement: "bottom",
  },
  {
    id: "command",
    target: "tour-command",
    title: "Jump with ⌘K",
    body: "Open the command palette to jump to any module or reopen this Platform Guide without hunting through the sidebar.",
    path: "/",
    placement: "bottom",
  },
  {
    id: "monitor",
    target: "nav-monitor",
    title: "Threat Monitor",
    body: "Watch live-style threat alerts across protocols and chains, then drill into AI rapid-response analysis.",
    path: "/monitor",
    sidebar: true,
    placement: "right",
  },
  {
    id: "monitor-page",
    target: "page-monitor",
    title: "Alerts workspace",
    body: "Filter by severity and attack type, then open an alert for deeper context.",
    path: "/monitor",
    placement: "bottom",
  },
  {
    id: "intel",
    target: "nav-intel",
    title: "Exploit Intel",
    body: "Browse the exploit database, search by protocol or attack type, and pull technical analysis on known incidents.",
    path: "/intel",
    sidebar: true,
    placement: "right",
  },
  {
    id: "intel-page",
    target: "page-intel",
    title: "Intel feed",
    body: "Search and select an exploit entry for deep technical breakdowns.",
    path: "/intel",
    placement: "bottom",
  },
  {
    id: "lab",
    target: "nav-simulation",
    title: "Security Lab",
    body: "Run evidence-backed risk reviews. On EVM, validate selected risks on a disposable mainnet fork — never on live mainnet.",
    path: "/simulation",
    sidebar: true,
    placement: "right",
  },
  {
    id: "lab-page",
    target: "page-simulation",
    title: "Lab workspace",
    body: "Work through risk classes step by step, then validate findings in a safe fork environment.",
    path: "/simulation",
    placement: "bottom",
  },
  {
    id: "connectors",
    target: "nav-connectors",
    title: "Connectors",
    body: "Under Platform, connect providers from the marketplace to extend scans, research, and workflows.",
    path: "/connectors",
    sidebar: true,
    placement: "right",
  },
  {
    id: "connectors-page",
    target: "page-connectors",
    title: "Marketplace",
    body: "Browse and configure connectors for the services your security workflow needs.",
    path: "/connectors",
    placement: "bottom",
  },
  {
    id: "records",
    target: "nav-leaderboard",
    title: "Leaderboard & History",
    body: "Leaderboard ranks your top-scored contracts. History keeps recent scans handy so you can revisit reports.",
    path: "/leaderboard",
    sidebar: true,
    placement: "right",
  },
  {
    id: "account",
    target: "tour-account",
    title: "Account & wallet",
    body: "Sign in for usage tracking and connect a wallet when you want to scan from a linked address.",
    path: "/",
    placement: "bottom",
  },
  {
    id: "done",
    target: "tour-sidebar",
    title: "You’re set",
    body: "That’s the platform tour. Reopen Platform Guide anytime from the footer or ⌘K → Take a tour.",
    path: "/",
    sidebar: true,
    placement: "right",
  },
];
