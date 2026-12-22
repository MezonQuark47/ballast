# Native to Pharos: application draft

## Project name

Ballast

## Description (under 100 words)

Ballast is a treasury contract for idle USDC on Pharos. A company or DAO sets its limits: approved vaults, a cap per vault, a cash reserve, a loss limit and a daily cost limit for the agent. The contract enforces them. An agent moves cash between the treasury and Pharos yield vaults inside those limits, and it cannot withdraw. Ballast also tracks something TVL hides: how much of a vault can leave right now. Contracts, agent and app are built. On a mainnet fork, the agent used two live USDC vaults and pulled back when one ran low.

## Why Pharos

- Most value on Pharos sits in yield vaults. Ballast gives that capital a safer way in and out, and gives new vaults a route to depositors.
- It follows the agent-native direction: a narrow, on-chain permission for an agent, instead of a shared wallet key.

## What we ask for

- Introductions to vault curators and to two or three treasuries willing to pilot
- An audit before any mainnet money
- Legal guidance on running this for third parties

## Fill in before sending

- Links on Pharos Atlantic after the new deployment: factory, demo treasury, one move made by the agent
- Team: names, roles, links
- Testnet URL, repository, demo video
