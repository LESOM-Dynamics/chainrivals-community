# Security Lab

UI route: **`/simulation`** (WatchTower module).  
View: `src/views/SimEngine.tsx`.

Two complementary tools:

1. **Threat Hypothesis Engine** — read-only AI pipeline over collected evidence  
2. **EVM fork simulation** — allowlisted harnesses on a disposable state fork  
3. **Sandboxed Foundry PoCs** — your or templated forge-std tests run in an isolated sandbox (Vercel Sandbox, E2B, Daytona, Railway or a self-hosted ChainRivals Runner) against a fork through a read-only RPC relay. See [SANDBOXES.md](SANDBOXES.md).  

## Threat Hypothesis Engine

| | |
| --- | --- |
| API | `POST /api/hypothesis` |
| Cell | `src/lib/server/agents/cells/hypothesisEngine.ts` |
| Flow | evidence gatherer → hypothesis generator → critic (sequential) |

The UI maps a selected attack-vector id to a focus category and shows retained vs rejected hypotheses plus the agent trace. It does **not** fabricate exploit steps or live state-diffs.

Client: `runHypothesisEngine()` in `src/lib/api.ts`.

## Fork simulation (EVM only)

| | |
| --- | --- |
| API | `GET`/`POST /api/simulation/run` |
| Server | `src/lib/server/simulation/` |
| Input schema | `ForkSimInputSchema` in `types.ts` (EVM address, chainId, vectorId, `authorized: true`) |

### Backends

Configure **one** path:

| Path | Env |
| --- | --- |
| Tenderly (preferred on Vercel) | `TENDERLY_ACCESS_KEY`, `TENDERLY_ACCOUNT_SLUG`, `TENDERLY_PROJECT_SLUG` |
| Self-hosted Anvil / fork RPC | `EVM_FORK_RPC_URL` |

`GET /api/simulation/run` reports whether simulation is configured and returns the disclaimer.

### Outcomes

| `outcome` | Meaning |
| --- | --- |
| `vulnerable` | Harness conditions met on the fork |
| `not_reproduced` | Harness did not reproduce |
| `inconclusive` | Incomplete / ambiguous |
| `error` | Infrastructure or input failure |

Always treat results as **fork-only**. Disclaimer text is returned with every result (`FORK_DISCLAIMER`).

### Arc / special chains

`EVM_FORK_RPC_URL` is one fork of one chain. Sims on other chains are refused with a clear error. Arc needs an Arc-aware fork (`arc-anvil`) for accurate USDC / PREVRANDAO semantics — see [ENV_SETUP.md](ENV_SETUP.md#1b-blockscout-arc-mainnet-and-arc-testnet).

## Attack vectors

Canonical vectors come from each chain adapter’s `attackVectors()`.  
EVM fork vector ids are constrained in `src/lib/simulation/vectorFocus.ts` / `EVM_FORK_VECTOR_IDS`.

## Operator checklist

- [ ] Tenderly **or** fork RPC configured for Preview + Production if you advertise the lab
- [ ] Never point harnesses at live mainnet broadcast
- [ ] Smoke: open `/simulation`, run hypothesis on a known contract; if configured, run one allowlisted fork vector

## Related

- [PRODUCT.md](PRODUCT.md#security-lab-simulation)
- [SECURITY.md](SECURITY.md)
- [AI_AGENTS.md](AI_AGENTS.md)
