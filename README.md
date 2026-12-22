# Ballast

A treasury contract for idle USDC on Pharos. The owner sets limits, the contract enforces them, and an agent moves cash between the treasury and approved yield vaults. The agent cannot withdraw.

**Status:** testnet stage, not audited, not deployed to mainnet. Do not use it with real money.

## Why

A vault's size says little about how fast you can leave it. On 2026-12-22, two USDC vaults on Pharos mainnet held about $31.5M, and about $3.3M of that could be withdrawn at that moment. The front page reads these figures live from the chain.

## What is enforced where

| Limit | Contract | Agent |
|---|---|---|
| Only approved vaults | yes | yes |
| Cap per vault, checked on deposit | yes | yes, and pulls back when over |
| Cash reserve, checked on deposit | yes | yes, and refills it |
| Loss limit: no deposits after a price fall | yes | yes, and pulls out |
| Position under 25% of the vault's free cash | no | yes |
| No new money when under 5% of a vault is free | no | yes |

The owner can withdraw cash or vault shares at any time. If a vault has no free cash, the owner can still take the shares.

## Known limits

- Values come from each vault's own `convertToAssets`. A vault that misreports its price misleads the treasury, so approve vaults with care.
- A stolen agent key cannot withdraw, but it can move cash between approved vaults within the limits, and it picks its own slippage bound.
- Caps are checked when cash goes in. Yield or a loss elsewhere can push a position over its cap until the next move.
- Free cash is read exactly for Morpho Vault V2 and the demo vaults. For any other ERC-4626 vault only its idle cash counts, so the agent stays out of vaults that keep none.
- The agent has run against the live mainnet vaults only on a local fork.

## Layout

- `contracts/`: `Treasury`, `TreasuryFactory`, demo token and vaults, Foundry tests
- `web/`: Next.js app
- `web/agent/run.ts`: the agent
- `web/src/lib/planner.ts`: the decisions, as pure functions

## Run it

```bash
cd contracts && npm install --ignore-scripts
npm run build
npm test            # unit, fuzz and invariant tests
npm run test:fork   # deposits into and exits the live mainnet vaults on a local fork

cd ../web && npm install
npm test            # planner tests
npm run dev
```

Deploy to Pharos Atlantic with a funded testnet key:

```bash
cd web && npm run deploy   # asks for the key
TREASURY=0x... npm run agent -- --once   # asks for the agent's key
```

To watch the agent work with the live Morpho vaults, start a fork and run the scenario:

```bash
anvil --fork-url https://rpc.pharos.xyz --chain-id 1672 --block-time 1
cd web && node scripts/fork-scenario.ts
```

It spreads $400,000 of test cash, lets the largest depositor drain one vault, and checks that the agent pulls back.

For a fully local run, start Anvil with `--chain-id 688689`, run `node scripts/local-setup.ts`, deploy with `node scripts/deploy.ts local`, and start the app with `NEXT_PUBLIC_LOCAL=1`.
