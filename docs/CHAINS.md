# Chains and adapters

How multi-chain support works, and what each ecosystem needs.

## Adapter pattern

Every ecosystem implements `ChainAdapter` (`src/adapters/types.ts`) and registers in `src/adapters/registry.ts`.

| Ecosystem folder | Id |
| --- | --- |
| `src/adapters/evm/` | `evm` |
| `src/adapters/solana/` | `solana` |
| `src/adapters/stellar/` | `stellar` |
| `src/adapters/aptos/` | `aptos` |
| `src/adapters/sui/` | `sui` |
| `src/adapters/cosmwasm/` | `cosmwasm` |
| `src/adapters/near/` | `near` |

Helpers: `getAdapter`, `getAdapterForChain`, `detectAddressAcrossAdapters`, `ALL_CHAINS`.

Chain lists for the UI are re-exported from adapters via `src/lib/constants.ts` (`CHAINS`, `MAINNET_CHAINS`, …). **Add new chains inside the adapter, not in constants.**

## Per-ecosystem cheat sheet

| Ecosystem | Networks (examples) | Evidence | Required / recommended env |
| --- | --- | --- | --- |
| **EVM** | Ethereum, Base, Arbitrum, Polygon, BNB, Optimism, Avalanche, Arc + testnets | Verified Solidity/Vyper via Etherscan V2; Arc via Blockscout | `ETHERSCAN_API_KEY`; `BLOCKSCOUT_API_KEY` for Arc; `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` for wallets |
| **Solana** | Mainnet, Devnet | Program account, upgrade authority, Anchor IDL, OtterSec verified-build + GitHub Rust/Anchor sources when linked; Investigator SOL/SPL tracing | `SOLANA_*_RPC_URL` strongly recommended; optional `GITHUB_TOKEN` for verified-source pulls |
| **Stellar** | Mainnet, Testnet, Futurenet | Contract metadata + Soroban rules | Freighter for wallet; optional contract indexer URL |
| **Aptos** | Mainnet, Testnet | Move module ABI / entry functions | Optional dedicated fullnode URLs |
| **Sui** | Mainnet, Testnet | Normalized Move modules | **`SUI_MAINNET_RPC_URL` + `SUI_TESTNET_RPC_URL` required** (no public fallback) |
| **CosmWasm** | Neutron, Osmosis, Juno, Stargaze (+ testnet) | Contract info + code history via LCD | Public LCD defaults; no special key for basic scans |
| **NEAR** | Mainnet, Testnet | Account state, code hash, access keys, NEP-330 metadata | Defaults to FastNEAR; optional `NEAR_*_RPC_URL`; indexer for sub-accounts |

Full evidence table also lives in the root [README](../README.md#evidence-by-ecosystem).

## Wallet connect vs wallet sign-in

| Action | Ecosystems | Signs? |
| --- | --- | --- |
| Scanner / browse connect | EVM (RainbowKit), Solana/Aptos/Sui (Wallet Standard), NEAR Connect, Freighter | Address only — no tx |
| Account sign-in | Solana, NEAR, Stellar, Aptos, Sui | One message / NEP-413 |

UI helpers: `src/wallet/`, `src/components/EcosystemWalletConnect.tsx`.

## Discovery

`POST /api/discover` → `src/lib/server/walletDiscovery.ts` + adapter `listRelatedPrograms`.

Optional indexer contracts (JSON shapes in [PRODUCTION.md](PRODUCTION.md#optional-external-data-contracts)):

- `SOLANA_PROGRAM_INDEXER_URL`
- `STELLAR_CONTRACT_INDEXER_URL`
- `NEAR_CONTRACT_INDEXER_URL`

Without indexers, discovery reports unavailable rather than guessing.

## Adding a chain or ecosystem

See [DEVELOPMENT.md](DEVELOPMENT.md#adding-or-changing-a-chain-adapter). Minimum bar:

1. Implement / extend adapter methods without throwing from `fetchProgram`
2. Register in `ADAPTERS`
3. Document new env in `.env.example` + [ENV_SETUP.md](ENV_SETUP.md)
4. Add tests; smoke-scan a known address

## Related

- [ARCHITECTURE.md](ARCHITECTURE.md)
- [ENV_SETUP.md](ENV_SETUP.md)
- [TROUBLESHOOTING.md](TROUBLESHOOTING.md#scans-and-evidence)
