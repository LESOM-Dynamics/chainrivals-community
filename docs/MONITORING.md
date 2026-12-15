# Monitored contracts and real-time alerts

Add contracts at **/monitor** (the number you can watch depends on your plan). Two sources raise alerts for them:

1. **Threat Monitor feeds** that mention the address (Forta, your own feeds, web reports).
2. **The contract's own chain activity**, read straight from an RPC node:

| Rule | Severity |
| --- | --- |
| Ownership transferred (or renounced), ownership transfer started | critical / high |
| Proxy implementation or beacon upgraded, proxy admin changed | critical |
| Role granted / revoked (AccessControl) | high / medium |
| Paused / unpaused | high / medium |
| The contract approves a spender for an unlimited amount | high |
| Tokens leave the contract | recorded (info) |
| 4+ token transfers out in one transaction, or 10+ within 10 blocks: possible drain | critical |

Each alert names the event and the transaction. High and critical alerts go to your own connector channels (Slack, Discord, Teams, PagerDuty…) granted to Threat Monitor. Rules: `src/lib/server/monitorStream/rules.ts`.

## Polling (works everywhere)

The scheduled job (`/api/cron/connector-deliveries`) reads each chain's logs from the block the previous run reached, up to `MONITOR_POLL_MAX_BLOCKS` (default 500) per run. Alerts arrive within one schedule interval. RPC per chain: `MONITOR_RPC_URL_<chainId>`, else the chain's public RPC (fine for testing, rate-limited in production).

## Real-time stream (seconds)

Serverless hosts cannot hold WebSockets, so the stream runs as a small always-on process:

```bash
CHAINRIVALS_URL=https://your-deployment \
MONITOR_STREAM_SECRET=… \
node scripts/monitor-stream.mjs
```

- Node 22+, no dependencies. Run it in a container, on a VM, as a systemd service, or on a ChainRivals Compute machine.
- Set `MONITOR_WS_URL_<chainId>` (e.g. `MONITOR_WS_URL_1=wss://…`) on the deployment or next to the worker; chains without one stay on polling.
- The worker asks the deployment which contracts to watch (every minute), subscribes with `eth_subscribe("logs")`, and posts logs to `/api/monitors/stream` every 2 seconds.
- On every connect and reconnect it first backfills from the last delivered block over HTTP, so a dropped socket loses nothing. Logs seen twice are recorded once.
- `MONITOR_STREAM_SECRET` must match on both sides (the deployment falls back to `CRON_SECRET`).

The monitor list shows "live stream" while the worker is delivering, or how far the polling scan has read.

## Limits

- EVM chains only for chain activity (Threat Monitor feeds cover the others).
- Native ETH leaving a contract emits no log and is not seen by these rules; token outflows and admin actions are.
- Rules are deliberately simple and explainable. They are early warnings, not proof of an attack.
