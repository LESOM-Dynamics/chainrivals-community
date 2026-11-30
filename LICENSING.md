# Licensing

This repository is the **Community edition** of ChainRivals (WatchTower), the open part of
the ChainRivals open-core product.

| Part | What it is | License |
| --- | --- | --- |
| **WatchTower** | Scanner, Threat Monitor, Exploit Intel, Security Lab (sandboxed Foundry PoCs), Connectors, Signal | [AGPL-3.0](LICENSE) |
| **Chain adapters** (`src/adapters/**`) | EVM, Solana, Stellar, Aptos, Sui, CosmWasm, NEAR evidence adapters | [Apache-2.0](src/adapters/LICENSE) |

**Investigator** (incident response, cross-chain fund tracing, interventions, exploit replay
in cases) is a commercial module of ChainRivals Cloud. It is not in this repository and
cannot be self-hosted. See [docs/EDITIONS.md](docs/EDITIONS.md).

## Why these licenses

- **AGPL-3.0 for WatchTower.** Anyone can read, run, modify and self-host it. If you offer a
  modified WatchTower to others over a network, you must publish your changes, which keeps
  improvements in the commons.
- **Apache-2.0 for adapters.** They are building blocks; a permissive license lets auditors,
  wallets and other security tools adopt them freely.

## Contributions

External contributions require agreeing to the [Contributor License Agreement](CLA.md) (the
CLA bot asks on your first pull request). The CLA lets ChainRivals keep offering WatchTower
under AGPL-3.0 while also shipping it inside ChainRivals Cloud.
