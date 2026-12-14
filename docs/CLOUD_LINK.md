# Cloud Link: connect a self-hosted install to ChainRivals Cloud

A self-hosted ChainRivals Community install works on its own. Linking it to a ChainRivals Cloud
workspace adds what only Cloud can offer, without moving your machines or data:

| With a link | What it does | Plan of the Cloud workspace |
| --- | --- | --- |
| **Always-on hosted watchers** | Compute → Run / watch → *Run on: ChainRivals Cloud*. The watcher runs on VMs ChainRivals hosts, so it keeps going when your machines sleep. Its findings come back to this install's Threat Monitor and case timeline. | Pro and above (hosted watchers and minutes per plan) |
| **ChainRivals network intel feed** | Threat Monitor shows signals pooled across Cloud workspaces (published only when several workspaces report them) | Pro and above |
| **Contribute your findings** | Findings from this install's machines are offered to the feed; Cloud keeps them only if the workspace opted in (Cloud → Compute → Network intel) | Any |
| **Open Investigator cases** | Threat Monitor → *Escalate to ChainRivals Investigator* opens the case straight in your Cloud workspace | Investigator plan |

Nothing is sent to Cloud until you link the install. Your machines keep pairing with this install;
their secrets and shared folders never leave them. Hosted VMs have their own RPC endpoints and
can't read your machines' secrets or folders.

## Link it

1. In ChainRivals Cloud, as a workspace owner or admin: **Compute → Cloud Link → Create a link token**.
   Copy the `crl_…` token (shown once).
2. On this install, either
   - in the app, as an install admin: **Compute → ChainRivals Cloud**, paste the Cloud address and the
     token, **Link**. Install admins are the emails in `CHAINRIVALS_ADMIN_EMAILS`. The token is stored
     encrypted with `CONNECTORS_ENCRYPTION_KEY`; or
   - on the server: set `CHAINRIVALS_CLOUD_URL` (e.g. `https://app.chainrivals.xyz`) and
     `CHAINRIVALS_CLOUD_LINK_TOKEN`, then restart. This wins over a link saved in the app.
3. Apply `supabase/migrations/20261215010000_cloud_connection.sql` if you link in the app.

Only install admins can link: a link sends this install's findings and jobs to one Cloud workspace,
so on a shared install no single user should choose where they go.

## How it works

- The install calls Cloud over HTTPS with the link token (`/api/cloud/v1/*`). Cloud never connects
  to the install, so it can stay behind a firewall.
- An always-on job is created in Cloud and mirrored here (`compute_jobs.target = 'cloud'`,
  `remote_job_id`). The Compute page and the scheduled job (`/api/cron/connector-deliveries`)
  pull its status, output and new findings. Each finding is recorded once and delivered to the
  watcher's Threat Monitor contract or case, like a finding from your own machine.
- Cancel an always-on job here and it is cancelled in Cloud too.
- The network feed appears in Threat Monitor as the source *ChainRivals network*.
- To unlink: Compute → ChainRivals Cloud → **Unlink** (or remove the env variables), and revoke the
  token in Cloud. Jobs already running in Cloud keep running until you cancel them there.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| "The Cloud link token was revoked or is wrong" | Create a new token in Cloud and link again |
| Run on: ChainRivals Cloud is greyed out | The workspace's plan has no hosted compute, or this month's minutes are used up |
| Network source shows *unconfigured* | The workspace's plan doesn't include the network feed |
| Link form says only admins can link | Add your email to `CHAINRIVALS_ADMIN_EMAILS` and restart |
