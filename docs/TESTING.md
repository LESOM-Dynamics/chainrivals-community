# Testing

## Commands

| Command | What it runs |
| --- | --- |
| `bun run test` | Vitest once |
| `bun run test:watch` | Vitest watch |
| `bun run typecheck` | `tsc --noEmit` |
| `bun run lint` | ESLint |
| Playwright | Configured via `playwright.config.ts` / `playwright-fixture.ts` for browser flows |

Vitest setup: `vitest.config.ts`, `src/test/setup.ts`.

## What we unit-test today

Prefer colocated `*.test.ts` next to the code. High-value areas already covered or expected:

| Area | Examples |
| --- | --- |
| Adapter registry | `src/adapters/registry.test.ts` |
| Connectors registry | `src/lib/server/connectors/registry.test.ts` |
| Wallet auth | `src/lib/server/walletAuth/walletAuth.test.ts` |
| Fork runner | `src/lib/server/simulation/forkRunner.test.ts` |

When you add adapters, validators, or pure server helpers, add tests in the same PR.

## Manual smoke (every feature PR)

1. `bun run dev`
2. `GET /api/health` → ready
3. Exercise the path you changed (scan, wallet, connector, IR, lab, …)
4. For deploy-facing changes, also walk [PRODUCTION.md smoke test](PRODUCTION.md#smoke-test)

### Known-good addresses

| Chain | Address | Expect |
| --- | --- | --- |
| Ethereum | `0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48` | USDC verified source |
| Arc Testnet | `0x3600000000000000000000000000000000000000` | FiatTokenProxy (needs Blockscout key for reliability) |
| Solana | `JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4` | Program + IDL summary |
| Sui | `0x2` | Framework modules (needs Sui RPC env) |
| NEAR | `v2.ref-finance.near` | Code hash / access-key details |

## Playwright tips

- Keep secrets out of traces and fixtures
- Prefer asserting UI states (Evidence tab, health, dialogs) over brittle screenshot-only tests
- Run against `bun run dev` or a Preview URL with non-production keys

## CI expectations

Before opening a PR:

```sh
bun run typecheck && bun run test && bun run lint
```

See [CONTRIBUTING.md](../CONTRIBUTING.md).

## Related

- [DEVELOPMENT.md](DEVELOPMENT.md)
- [TROUBLESHOOTING.md](TROUBLESHOOTING.md)
