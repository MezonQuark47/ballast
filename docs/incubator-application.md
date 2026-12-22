# Native to Pharos: application draft

## Project name

Ballast (working name)

## Description (under 100 words)

Ballast is a treasury contract for idle USDC on Pharos. A company or DAO sets its limits: approved vaults, a cap per vault, a cash reserve and a loss limit. The contract enforces them. An agent moves cash between the treasury and Pharos yield vaults inside those limits, and it cannot withdraw. Ballast also tracks something TVL hides: how much of a vault can leave right now. Contracts, agent and app are built. On a mainnet fork, the agent used two live Pharos USDC vaults and pulled back when one ran low on cash.

## Why Pharos

- Most value on Pharos sits in yield vaults. Ballast gives that capital a safer way in and out, and gives new vaults a route to depositors.
- It follows the agent-native direction: a narrow, on-chain permission for an agent, instead of a shared wallet key.

## What we ask for

- Introductions to vault curators and to two or three treasuries willing to pilot
- An audit before any mainnet money
- Legal guidance on running this for third parties

## Questions to send to incubate@pharos.xyz

1. What form does the support take (grant, equity, tokens), and what is the usual size?
2. Can a team based in Turkey take part, and is a registered company required?
3. Is a working testnet product enough for review, or do you expect mainnet usage?
4. Does Ballast overlap with the savings product Pharos has planned?

## Fill in before sending

- Team: names, roles, links
- Testnet URL, repository, demo video
