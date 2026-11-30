# Licensing

ChainRivals is **open core**.

| Part | What it is | License | Where it runs |
| --- | --- | --- | --- |
| **WatchTower** (Community edition) | Scanner, Threat Monitor, Exploit Intel, Security Lab, Connectors, Signal | [AGPL-3.0](LICENSE) | Self-hosted or ChainRivals Cloud |
| **Chain adapters** (`src/adapters/**`) | EVM, Solana, Stellar, Aptos, Sui, CosmWasm, NEAR evidence adapters | [Apache-2.0](src/adapters/LICENSE) | Anywhere — embed them in your own tools |
| **Investigator** (`src/ee/**` and the other `CLOUD_ONLY_PATHS` in [`editions.config.mjs`](editions.config.mjs)) | Incident response, cross-chain fund tracing, entities, interventions, reports | [ChainRivals Commercial License](src/ee/LICENSE) | ChainRivals Cloud only |

## Why these licenses

- **AGPL-3.0 for WatchTower.** Anyone can read, run, modify and self-host it. If you
  offer a modified WatchTower to others over a network, you must publish your
  changes. That keeps improvements in the commons and stops a third party from
  reselling a closed fork as a hosted service.
- **Apache-2.0 for adapters.** They are building blocks; a permissive license lets
  auditors, wallets and other security tools adopt them freely, which grows the
  ecosystem around WatchTower.
- **Commercial for Investigator.** Each investigation depends on proprietary
  tracing heuristics, attribution data and issuer / exchange / law-enforcement
  workflows. It is offered as a managed service and is never distributed.

## Where the code lives

This (private) repository is the **ChainRivals Cloud** source of truth and contains
both editions. The public Community repository is generated from it:

```sh
npm run export:community -- ../chainrivals-community
```

The export copies git-tracked files only, removes every Cloud-only and internal path,
and fails if any commercial-licensed source or `@/ee` import would leak. An ESLint
rule (`no-restricted-imports`) stops Community code from importing `src/ee`.

## Contributions

External contributions to the Community edition require agreeing to the
[Contributor License Agreement](CLA.md). The CLA lets ChainRivals keep offering
WatchTower under AGPL-3.0 while also shipping it inside ChainRivals Cloud and in
commercially licensed private deployments.
