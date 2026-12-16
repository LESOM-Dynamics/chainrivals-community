# Vanta (compliance evidence)

ChainRivals sends its security records to your own Vanta tenant, so SOC 2, ISO 27001 and similar audits can use them as evidence.

| ChainRivals record | Vanta resource | Edition | Granted to |
| --- | --- | --- | --- |
| Monitored smart contracts (WatchTower), with alert counts for the last 30 days | Custom Resource "ChainRivals monitored contract" | Community and Cloud | WatchTower |
| Investigator cases and their tasks (drills left out) | Security Tasks, with priority P0–P4 from case severity | Cloud | Investigator |

The connection is a **private integration** built on Vanta's Build Integrations API ([Vanta docs](https://developer.vanta.com/docs/quickstart/build-private-integration)). ChainRivals only pushes; the one read it makes is the health check, which counts what ChainRivals already sent.

## Set up in Vanta

1. **Settings → Developer Console → Create**, choose **Build Integrations** and **Private**. Copy the **client ID** (`vci_…`) and **client secret** (`vcs_…`).
2. In the app's **Resources** tab, add a resource with base type **Custom Resource**, named `ChainRivals monitored contract`, and paste this JSON Type Definition for its fields:

   ```json
   {
     "properties": {
       "chain": { "type": "string" },
       "address": { "type": "string" },
       "label": { "type": "string" },
       "monitoring": { "enum": ["live", "polling", "alerts_feed"] },
       "alerts30d": { "type": "int32" },
       "criticalAlerts30d": { "type": "int32" },
       "highAlerts30d": { "type": "int32" },
       "monitoredSince": { "type": "timestamp" }
     },
     "optionalProperties": {
       "lastAlertAt": { "type": "timestamp" }
     }
   }
   ```

   Save it and copy its **Resource ID**.
3. On ChainRivals Cloud, add a second resource with base type **Security Task** and copy its Resource ID.
4. Optional: write **Custom Tests** on the contract resource, for example "every contract has `monitoring` other than `alerts_feed`" (watched on-chain, not only through the threat feed) or "`criticalAlerts30d` is 0".

## Connect in ChainRivals

1. **Connectors → Vanta → Connect** in the workspace whose records you want in Vanta. Enter the client ID, secret and the Resource IDs. Vanta Gov tenants set the API URL to `https://api.vanta-gov.com`.
2. Grant the connector to **WatchTower** (contracts) and, on Cloud, **Investigator** (cases). A type that is not granted is never sent.
3. Links in Vanta must be https. ChainRivals uses `APP_URL`; a self-hosted install without a public https address fills **ChainRivals https address for links**.
4. Press **Sync now** in the connector's details to send the first batch.

## How syncing works

- The scheduled job (`/api/cron/connector-deliveries`) syncs each connected workspace when its last sync is older than `VANTA_SYNC_INTERVAL_MINUTES` (default 60). Vercel's default schedule for that route is daily; schedule it hourly (or run host cron) for hourly evidence.
- Each sync sends the **complete** list for each type: Vanta deletes whatever a sync leaves out. So if ChainRivals cannot read a list completely, it skips that type and Vanta keeps what it had. More than 10,000 records of one type is refused rather than cut short.
- Contracts monitored by any member of the workspace are included. The same chain + address watched by several members is one Vanta record, with their alerts added together.
- Case creators' and task assignees' email addresses are sent as Security Task assignees, so Vanta can attribute SLAs. Nothing else about people is sent.
- Case states map as: open → `OPEN`, investigating → `IN_PROGRESS`, resolved or dismissed → `CLOSED` (dismissed cases carry a `dismissed` label). Task states: open → `OPEN`, in_progress → `IN_PROGRESS`, done or cancelled → `CLOSED`.
- Every sync is logged on the installation (`connector_events`, kind `vanta.sync`) and shown in the connector's details. A failed type sets the connector's health to degraded or error with the reason.

## API

| Method | Route | Who |
| --- | --- | --- |
| `GET` | `/api/connectors/installations/[id]/sync` | Workspace members: the last 10 syncs |
| `POST` | `/api/connectors/installations/[id]/sync` | Workspace admins: sync now |
