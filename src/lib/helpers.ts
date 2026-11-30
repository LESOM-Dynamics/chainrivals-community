export const short = (a: string) => a ? (a.slice(0, 6) + "…" + a.slice(-4)) : "";
export const fmtUSD = (n: number) => n >= 1e9 ? `$${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(0)}K` : `$${n}`;
export const scoreCol = (s: number) => s >= 80 ? "#22c55e" : s >= 60 ? "#facc15" : s >= 40 ? "#f97316" : "#ef4444";
export const riskLbl = (s: number) => s >= 80 ? "Low Risk" : s >= 60 ? "Medium Risk" : s >= 40 ? "High Risk" : "Critical Risk";
export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
export const agoStr = (iso: string) => {
  const s = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86400)}d ago`;
};
export const randHex = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join("");
export const randAddr = () => "0x" + randHex(40);
export const randTx = () => "0x" + randHex(64);
