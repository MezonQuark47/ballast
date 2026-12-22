# Native to Pharos: application

## Name

Ballast

## In one line

An AI treasurer for company cash on Pharos, held to its owner's limits by a contract.

## Description (under 100 words)

Ballast is an AI treasurer for company cash on Pharos. The owner writes a mandate and sets limits in a contract. The agent pays bills on their day, weighs any-day vaults against fixed-date ones, asks for exits before the deadline and stores the reason for every decision on chain. The contract gives it no way to send money anywhere else. Contracts, agent, app and an endpoint for other agents run on Atlantic. On a copy of mainnet, it got 95% of its money out of a live USDC vault that the largest holder had just drained.

## The problem

Vaults on Pharos pay for idle dollars. Whoever puts a company's cash there takes on a job: some vaults pay out any day but only as far as they have cash, others pay once a quarter and only to those who asked in time, and payroll is on the first of the month either way.

On 22 December 2026, two USDC vaults on Pharos mainnet held about $31.5M, and about $3.8M of it could have left at that moment. One address held over 99.9% of the larger one. A treasurer has to watch this every day. Small companies rarely have one, and their dollars stay idle.

## What we built

- **A treasury contract.** The owner approves vaults and bills, sets caps, a cash reserve, a loss limit and a daily cost limit, and writes a mandate in plain words.
- **An agent.** Code does what cannot wait, such as paying a due bill. Claude decides the rest from the mandate and the numbers, and tries every plan against the limits first. Moves and reason go on chain in one transaction.
- **An app.** The owner describes the company in a few sentences, checks the proposed rules, and opens a treasury with one signature. After that they can ask questions or change the rules in a conversation, and sign what comes out of it.
- **An endpoint for other agents.** Over MCP they can look at a treasury, try a plan and get back an unsigned transaction.

## Why Pharos, and why now

Pharos wants agents that direct capital into real-world products. A [report by Blockworks](https://app.blockworks.com/report/beyond-tokenization-the-execution-layer-for-agent-driven-finance) of November 2026, commissioned by DPLabs, describes what such an agent needs and uses a treasury as its example. This is where Ballast stands on each point:

| What the report asks for | What Ballast does |
|---|---|
| Limits enforced outside the model | The contract refuses. On the front page, visitors can give the agent bad orders and watch the live contract turn them down |
| Permission that can be taken back | One signature turns the agent off. The owner can cancel the exit requests it left open |
| On-demand vaults weighed against scheduled ones, with coming cash needs in view | The agent sees the money within reach after every bill and payday, and asks for an exit before the deadline when a bill would come up short |
| The same loans recognised in different wrappers | Vaults with the same loans share a group, and the group has its own cap |
| The same assumptions on fees and rewards | Yield is measured from each vault's own share price, without reward programs |
| A request told apart from cash | Exit requests are tracked in the contract and count as part of the position until they are paid |
| Less idle time after a payout | The agent collects a payout and decides about it in the same transaction |
| Records that link mandate, inputs, decision and receipts | Each decision stores the mandate version, the block it was based on, the reason and its moves |

It works with what is on Pharos today: Morpho USDC vaults and Axil Prime Credit, with their real deadlines.

## What has been shown

- On a copy of Pharos mainnet, with $400,000 in cash and $105,332 in Axil Prime Credit, the agent asked Axil for $50,000 ahead of an invoice and put the spare cash into two live USDC vaults. When the largest holder drained the bigger one, it took $239,005 back in one transaction. The rules ran alone in this test.
- Unit, fuzz and invariant tests cover the contracts, and three more run against the live mainnet vaults on a fork.
- Anyone can watch the demo treasury on Atlantic without a wallet, and read what the agent decided and why.

## What has not

- No audit yet, and no mainnet money.
- No outside users yet.
- Mandates, bills and reasons are public, because the chain is. Companies will want a private option before they put payroll on it.

## The first twelve weeks

1. **Weeks 1 to 3.** The agent runs on Atlantic every half hour with the live model. We publish what it does: idle cash, bills paid on time, plans the contract refused, and the cost of each decision.
2. **Weeks 4 to 6.** Two or three treasuries try it on testnet with their real calendar. We add alerts and support for multisig owners to the app.
3. **Weeks 7 to 10.** Audit and fixes.
4. **Weeks 11 and 12.** Mainnet with our own money and low caps, then the first pilot.

## What we ask for

- Introductions to vault curators and to two or three treasuries willing to pilot
- An audit before any mainnet money
- Legal guidance on running this for third parties
- Early access to native gas sponsorship and agent accounts, so the agent does not need a funded key

## Fill in before sending

- Links on Atlantic after the new deployment: factory, demo treasury, one decision of the agent with its reason, the entry in the agent registry
- Site, repository, demo video
- Team: only in the form, not here
