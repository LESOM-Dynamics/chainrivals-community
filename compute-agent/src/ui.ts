import { createServer, type Server } from "node:http";
import { timingSafeEqual } from "node:crypto";
import type { ComputeAgent } from "./agent";
import { recentLog } from "./log";

function tokenOk(given: string | null, expected: string): boolean {
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Local dashboard on 127.0.0.1 only, protected by a random token (the tray and `chainrivals-agent ui`
 * open it with the token in the URL). Shows the VM, jobs and the agent-task approvals waiting here.
 */
export function startUi(agent: ComputeAgent): Promise<{ server: Server; url: string }> {
  const { uiPort, uiToken } = agent.cfg;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    // Only same-origin pages: refuse requests that a website could forge from a browser.
    const host = String(req.headers.host || "");
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) {
      res.writeHead(403).end();
      return;
    }
    const given = url.searchParams.get("t") || (req.headers["x-ui-token"] as string | undefined) || null;
    const send = (status: number, body: unknown, type = "application/json") => {
      res.writeHead(status, { "content-type": type, "cache-control": "no-store", "x-frame-options": "DENY", "referrer-policy": "no-referrer" });
      res.end(type === "application/json" ? JSON.stringify(body) : String(body));
    };
    if (!tokenOk(given, uiToken)) return send(401, { error: "Open the dashboard from the tray icon or `chainrivals-agent ui`." });
    if (req.method === "GET" && url.pathname === "/") return send(200, PAGE, "text/html; charset=utf-8");
    if (req.method === "GET" && url.pathname === "/api/state") return send(200, { ...agent.snapshot(), log: recentLog().slice(-80) });
    if (req.method === "POST") {
      // Mutations need the header token, never just the URL (so a link can't approve anything).
      if (!tokenOk((req.headers["x-ui-token"] as string | undefined) || null, uiToken)) return send(401, { error: "Missing x-ui-token." });
      let body: any = {};
      try {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(c as Buffer);
        body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
      } catch {
        return send(400, { error: "Invalid JSON." });
      }
      if (url.pathname === "/api/approve" || url.pathname === "/api/deny") {
        const ok = agent.approve(String(body.jobId || ""), url.pathname === "/api/approve");
        return send(ok ? 200 : 404, ok ? { ok: true } : { error: "No approval waiting for that job." });
      }
      if (url.pathname === "/api/pause" || url.pathname === "/api/resume") {
        agent.localPaused = url.pathname === "/api/pause";
        return send(200, { ok: true, paused: agent.localPaused });
      }
      if (url.pathname === "/api/cancel") {
        agent.cancel(String(body.jobId || ""), "Cancelled on the machine.");
        return send(200, { ok: true });
      }
    }
    return send(404, { error: "Not found" });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(uiPort, "127.0.0.1", () => resolve({ server, url: `http://127.0.0.1:${uiPort}/?t=${uiToken}` }));
  });
}

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>ChainRivals Compute</title>
<style>
:root{color-scheme:light dark;--bg:#0b0f17;--card:#121826;--muted:#8b95a7;--line:#1f2937;--ok:#22c55e;--warn:#f59e0b;--bad:#ef4444;--acc:#6366f1}
@media (prefers-color-scheme:light){:root{--bg:#f6f7fb;--card:#fff;--muted:#5b6474;--line:#e5e7eb}}
*{box-sizing:border-box}body{margin:0;font:14px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:var(--bg);color:CanvasText}
header{display:flex;align-items:center;gap:12px;padding:16px 20px;border-bottom:1px solid var(--line)}
h1{font-size:16px;margin:0}main{padding:20px;display:grid;gap:16px;max-width:980px;margin:auto}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px}
.card h2{font-size:13px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);margin:0 0 10px}
.dot{width:10px;height:10px;border-radius:50%;display:inline-block}.muted{color:var(--muted)}
table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:6px 4px;border-top:1px solid var(--line);vertical-align:top}th{color:var(--muted);font-weight:500;border-top:0}
button{font:inherit;border-radius:8px;border:1px solid var(--line);background:transparent;color:inherit;padding:6px 12px;cursor:pointer}
button.primary{background:var(--acc);border-color:var(--acc);color:#fff}button.danger{color:var(--bad)}
pre{white-space:pre-wrap;word-break:break-all;background:rgba(127,127,127,.08);padding:10px;border-radius:8px;max-height:280px;overflow:auto;font-size:12px;margin:6px 0}
.approval{border:1px solid var(--warn);border-radius:10px;padding:12px;margin-bottom:10px}.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.pill{font-size:12px;padding:2px 8px;border-radius:999px;border:1px solid var(--line)}
</style></head><body>
<header><span class="dot" id="dot"></span><h1 id="title">ChainRivals Compute</h1><span class="muted" id="msg"></span><span style="flex:1"></span><button id="pause"></button></header>
<main>
<section class="card" id="approvalsCard" hidden><h2>Waiting for your approval</h2><div id="approvals"></div></section>
<section class="card"><h2>This machine</h2><div id="machine"></div></section>
<section class="card"><h2>Running</h2><table><thead><tr><th>Job</th><th>Kind</th><th>Status</th><th></th></tr></thead><tbody id="running"></tbody></table></section>
<section class="card"><h2>Recent</h2><table><tbody id="history"></tbody></table></section>
<section class="card"><h2>Log</h2><pre id="log"></pre></section>
</main>
<script>
const T=new URLSearchParams(location.search).get("t");
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
async function post(p,b){await fetch(p+"?t="+T,{method:"POST",headers:{"content-type":"application/json","x-ui-token":T},body:JSON.stringify(b||{})});load()}
async function load(){
 const r=await fetch("/api/state?t="+T);if(!r.ok)return;const s=await r.json();
 const color={ready:"var(--ok)",starting:"var(--warn)",paused:"var(--warn)",error:"var(--bad)"}[s.localPaused||s.serverPaused?"paused":s.state]||"var(--muted)";
 document.getElementById("dot").style.background=color;
 document.getElementById("title").textContent=s.name+" · ChainRivals Compute";
 document.getElementById("msg").textContent=s.localPaused?"Paused on this machine":s.serverPaused?(s.pausedReason||"Paused in ChainRivals"):s.message;
 const pb=document.getElementById("pause");pb.textContent=s.localPaused?"Resume":"Pause";pb.onclick=()=>post(s.localPaused?"/api/resume":"/api/pause");
 const b=s.backend;
 document.getElementById("machine").innerHTML=
  '<div class="row"><span class="pill">'+esc(s.kind)+'</span><span class="pill">VM: '+esc(b?b.id+" ("+b.isolation+")":"none")+'</span><span class="pill">egress: '+esc(s.egress||"–")+'</span><span class="pill">agent tasks: '+(s.allowAgentTasks?"allowed":"off")+'</span></div>'+
  '<p class="muted">Server: '+esc(s.server)+' · host '+esc(s.hostname)+'</p>'+
  '<p class="muted">Shared folders: '+(s.shares.length?esc(s.shares.join(", ")):"none")+' · Secrets on this machine: '+(s.secrets.length?esc(s.secrets.join(", ")):"none")+'</p>'+
  '<details><summary class="muted">Backends found</summary><table>'+s.backends.map(x=>'<tr><td>'+esc(x.id)+'</td><td>'+(x.available?"✓":"–")+'</td><td class="muted">'+esc(x.note||"")+'</td></tr>').join("")+'</table></details>';
 const ap=document.getElementById("approvals");document.getElementById("approvalsCard").hidden=!s.approvals.length;
 ap.innerHTML=s.approvals.map(a=>'<div class="approval"><b>'+esc(a.name||"Agent task")+'</b><pre>'+esc(a.command)+'</pre><div class="muted">Network: '+esc(a.egress?.mode==="allowlist"?a.egress.domains.join(", ")||"none":a.egress?.mode||"deny-all")+(a.secretRefs.length?' · uses secrets: '+esc(a.secretRefs.join(", ")):"")+(a.shareRefs.length?' · reads folders: '+esc(a.shareRefs.join(", ")):"")+'</div><div class="row" style="margin-top:8px">'+(a.approvalMode==="cloud"?'<span class="muted">Your workspace has this approved by an approver in ChainRivals.</span>':'<button class="primary" data-a="'+a.id+'">Approve</button>'+(a.approvalMode==="either"?'<span class="muted">or approve it in ChainRivals</span>':''))+'<button class="danger" data-d="'+a.id+'">Deny</button></div></div>').join("");
 ap.querySelectorAll("[data-a]").forEach(x=>x.onclick=()=>post("/api/approve",{jobId:x.dataset.a}));
 ap.querySelectorAll("[data-d]").forEach(x=>x.onclick=()=>post("/api/deny",{jobId:x.dataset.d}));
 document.getElementById("running").innerHTML=s.running.length?s.running.map(j=>'<tr><td>'+esc(j.name||j.id)+'<div class="muted">'+esc(j.lastMessage||"")+'</div></td><td>'+esc(j.kind)+'</td><td>'+esc(j.status)+'</td><td><button class="danger" data-c="'+j.id+'">Stop</button></td></tr>').join(""):'<tr><td class="muted" colspan="4">Nothing running.</td></tr>';
 document.querySelectorAll("[data-c]").forEach(x=>x.onclick=()=>post("/api/cancel",{jobId:x.dataset.c}));
 document.getElementById("history").innerHTML=s.history.map(h=>'<tr><td>'+esc(h.name||h.id)+'</td><td>'+esc(h.kind)+'</td><td>'+esc(h.status)+'</td><td class="muted">'+new Date(h.at).toLocaleTimeString()+'</td></tr>').join("")||'<tr><td class="muted">No jobs yet.</td></tr>';
 const lg=document.getElementById("log");lg.textContent=s.log.join("\\n");lg.scrollTop=lg.scrollHeight;
}
load();setInterval(load,2000);
</script></body></html>`;
