# ChainRivals Runner

Open-source (AGPL-3.0) sandbox service for ChainRivals Security Lab PoCs and Investigator
exploit replays. Foundry, forge-std and common solc builds are baked into the image.

- Railway: deploy this folder (`railway.json`), set `RUNNER_TOKEN`, generate a domain.
- Docker: `docker build -t chainrivals/runner . && docker run -e RUNNER_TOKEN=… -p 8787:8787 chainrivals/runner`
- Per-sandbox egress firewall: add `--cap-add NET_ADMIN -e RUNNER_EGRESS_MODE=iptables`.

Then connect it in ChainRivals → Connectors. Full guide: [docs/SANDBOXES.md](../docs/SANDBOXES.md).
