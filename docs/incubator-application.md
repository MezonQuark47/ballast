# Native to Pharos: application draft

## Project name

Ballast

## Description (under 100 words)

Ballast is a treasury contract for idle USDC on Pharos. A company or DAO sets its limits: approved vaults, a cap per vault, a cash reserve and a loss limit. The contract enforces them. An agent moves cash between the treasury and Pharos yield vaults inside those limits, and it cannot withdraw. Ballast also tracks something TVL hides: how much of a vault can leave right now. Contracts, agent and app are built. On a mainnet fork, the agent used two live Pharos USDC vaults and pulled back when one ran low on cash.

## Why Pharos

- Most value on Pharos sits in yield vaults. Ballast gives that capital a safer way in and out, and gives new vaults a route to depositors.
- It follows the agent-native direction: a narrow, on-chain permission for an agent, instead of a shared wallet key.

## What we ask for

- Introductions to vault curators and to two or three treasuries willing to pilot
- An audit before any mainnet money
- Legal guidance on running this for third parties

## Proof on Pharos Atlantic (2026-12-22)

- Factory: https://atlantic.pharosscan.xyz/address/0x8e8ffc3d7fcb8ca1117caa439735470c941e0578
- Treasury in use: https://atlantic.pharosscan.xyz/address/0xf8E63225a69BBE767a8dCff9Dc4eA8dDeC87a5a4
- Move made by the agent with its own key: https://atlantic.pharosscan.xyz/tx/0x6bf36d5f866b498aede82a6350f9c2d63791680a4055f7528365c0c7ae0a5924

## Fill in before sending

- Team: names, roles, links
- Testnet URL, repository, demo video
