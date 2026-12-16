# Vanta (compliance evidence)

ChainRivals sends its security records to your own Vanta tenant, so SOC 2, ISO 27001 and similar audits can use them as evidence.

| ChainRivals record | Vanta resource | Edition | Granted to |
| --- | --- | --- | --- |
| Monitored smart contracts (WatchTower), with alert counts for the last 30 days | Custom Resource "ChainRivals monitored contract" | Community and Cloud | WatchTower |
| Investigator cases and their tasks (drills left out) | Security Tasks, with priority P0–P4 from case severity | Cloud | Investigator |

The connection is a **private integration** built on Vanta's Build Integrations API ([Vanta docs](https://developer.vanta.com/docs/quickstart/build-private-integration)), created by you in your own Vanta account. ChainRivals only pushes; the one read it makes is the health check, which counts what ChainRivals already sent. ChainRivals built this integration; it is not affiliated with or endorsed by Vanta.

## Set up in Vanta

1. **Settings → Developer Console → Create**, choose **Build Integrations** and **Private**. Copy the **client ID** (`vci_…`) and **client secret** (`vcs_…`). Make this app for ChainRivals only: Vanta lets an app hold one token at a time, so another tool sharing it would sign ChainRivals out, and ChainRivals refuses to sync if the same app is connected in two of its workspaces.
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
- Each sync sends the **complete** list for each type: Vanta deletes whatever a sync leaves out. ChainRivals guards that in five ways:
  1. If a list cannot be read completely, that type is skipped and Vanta keeps what it had.
  2. A list that would remove everything, or more than half of five or more records, is **held**. The connector shows why; a workspace admin presses **I checked: send anyway** to send it. Scheduled syncs never send a held list.
  3. The same Vanta app connected in two ChainRivals workspaces stops both from syncing, so they cannot erase each other's records.
  4. More than 10,000 records of one type, or more than 10 MB, is refused rather than cut short.
  5. A type that has not reached Vanta for over a day sets the connector's health to **error** with "Vanta has not been updated for over a day", so stale evidence is visible.
- Contracts monitored by any member of the workspace are included. The same chain + address watched by several members is one Vanta record, with their alerts added together.
- Case creators' and task assignees' email addresses are sent as Security Task assignees, so Vanta can attribute SLAs. Nothing else about people is sent.
- Case states map as: open → `OPEN`, investigating → `IN_PROGRESS`, resolved or dismissed → `CLOSED` (dismissed cases carry a `dismissed` label). Task states: open → `OPEN`, in_progress → `IN_PROGRESS`, done or cancelled → `CLOSED`.
- The close time sent to Vanta is when the case or task was closed (`closed_at` / `completed_at`, migration `20261217000000_investigator_closed_at.sql`), and stays fixed through later edits. Cases closed before that migration use their last update time.
- Case titles go to Vanta as task names. Keep names of victims and other personal details out of case titles if your Vanta tenant should not hold them.

## Disconnecting

Disconnecting stops syncing but leaves the last records in Vanta, where they would keep looking current. Before disconnecting, press **Remove ChainRivals records from Vanta** in the connector's details (or `POST /api/connectors/installations/[id]/sync` with `{ "clear": true, "confirm": "remove" }`).
- Every sync is logged on the installation (`connector_events`, kind `vanta.sync`) and shown in the connector's details. A failed type sets the connector's health to degraded or error with the reason.

## API

| Method | Route | Who |
| --- | --- | --- |
| `GET` | `/api/connectors/installations/[id]/sync` | Workspace members: the last 10 syncs |
| `POST` | `/api/connectors/installations/[id]/sync` | Workspace admins: sync now. Body `{ "confirmDrop": true }` sends a held list; `{ "clear": true, "confirm": "remove" }` removes everything ChainRivals sent |
