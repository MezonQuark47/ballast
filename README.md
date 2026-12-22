# Ballast

A treasury contract for idle USDC on Pharos. The owner sets limits, the contract enforces them, and an agent moves cash between the treasury and approved yield vaults. The agent cannot withdraw.

**Status:** testnet stage, not audited, not deployed to mainnet. Do not use it with real money.

## Why

A vault's size says little about how fast you can leave it. On 2026-12-22, two USDC vaults on Pharos mainnet held about $31.5M, and about $3.8M of that could leave at that moment, part of it only through a forced exit. The front page reads these figures live from the chain.

## What is enforced where

| Limit | Contract | Agent |
|---|---|---|
| Only approved vaults | yes | yes |
| Cap per vault, checked on deposit | yes | yes, and pulls back when over |
| Cash reserve, checked on deposit | yes | yes, and refills it |
| Loss limit: no deposits once a vault falls this far from its highest price | yes | yes, and pulls out |
| Daily cost: what the agent's moves may lose to fees and rounding | yes | stops at it |
| Position under 25% of the vault's free cash | no | yes |
| No new money when under 5% of a vault is free | no | yes |

The owner can withdraw cash or vault shares at any time. If a vault has no free cash, the owner can still take the shares. Pulling cash back is never blocked by a limit, except that the agent's forced exits must fit the daily cost.

The treasury keeps its own log of moves, so the app shows a full history without an indexer.

## Forced exit

A Morpho vault pays normal withdrawals from its idle cash and one market. Cash in its other markets can be freed by calling `forceDeallocate` first. The treasury does both in one transaction, and the agent uses it when a normal withdrawal is not enough. A vault may charge a penalty for this. Both vaults on the front page charged none on 2026-12-22.

## Known limits

- Values come from each vault's own `convertToAssets`. A vault that misreports its price misleads the treasury, so approve vaults with care.
- A stolen agent key cannot withdraw. It can move cash between approved vaults within the limits, and lose up to the daily cost limit each day until the owner switches it off.
- The loss limit counts from the highest price the treasury has recorded. The agent records new highs on its checks, so a rise and fall between two checks is missed.
- A vault that does not report a price counts as zero until it does.
- Caps are checked when cash goes in. Yield or a loss elsewhere can push a position over its cap until the next move.
- Free cash is read exactly for Morpho Vault V2 and the demo vaults. For any other ERC-4626 vault only its idle cash counts, so the agent stays out of vaults that keep none.
- The agent has run against the live mainnet vaults only on a local fork.

## Layout

- `contracts/`: `Treasury`, `TreasuryFactory`, demo token and vaults, Foundry tests
- `art/`: Blender scripts for the renders on the site. `orb.py` makes the sphere's frames, `limits.py` the four stills, `export.sh` the webp files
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
npm run agent -- --once    # every treasury that chose this agent, asks for the agent's key
```

The deploy also opens a demo treasury that anyone can view in the app without a wallet. `AGENT=0x...` sets the agent that treasuries opened in the app start with.

People who use the app need a wallet and nothing else. They open a treasury with one confirmation, with vaults, limits and agent already set. One agent process looks after every treasury that chose it, so nobody downloads code or hands over a key. Owners can switch the agent off or name their own at any time. The agent skips treasuries that hold vaults outside the deployment's list. `TREASURY=0x...` limits a run to one treasury.

To keep the agent running, `.github/workflows/agent.yml` checks all of them every half hour. It stays off until the repository has a variable `AGENT_ON` set to `true` and a secret `AGENT_KEY`. Use a testnet key that holds nothing but gas.

To watch the agent work with the live Morpho vaults, start a fork and run the scenario:

```bash
anvil --fork-url https://rpc.pharos.xyz --chain-id 1672 --block-time 1
cd web && node scripts/fork-scenario.ts
```

It spreads $400,000 of test cash, lets the largest depositor drain one vault, and checks that the agent pulls back.

For a fully local run, start Anvil with `--chain-id 688689`, run `node scripts/local-setup.ts`, deploy with `node scripts/deploy.ts local`, and start the app with `NEXT_PUBLIC_LOCAL=1`.
