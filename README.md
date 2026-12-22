![Ballast: an AI treasurer for company cash on Pharos](web/src/app/opengraph-image.jpg)

# Ballast

Ballast is an AI treasurer for a company's dollars on Pharos. The owner writes down what the money is for and sets limits in a contract. The agent pays the bills on their day, keeps enough cash within reach, puts the rest to work in approved vaults, and stores the reason for every decision on chain. It has no way to send money anywhere else.

**Status:** runs on Pharos Atlantic, the testnet. Not audited. Do not use it with real money.

## Why

Vaults on Pharos pay for idle dollars, but getting the dollars back is the hard part. Some vaults pay out any day, as far as they have cash. Others pay on fixed dates, and only to those who asked in time. A company has payroll on the first of the month either way.

On 22 December 2026, on Pharos mainnet:

- Two USDC vaults held about $31.5M. About $3.8M of that could have left at that moment.
- One address held over 99.9% of the larger one.
- Axil Prime Credit pays once a quarter. Requests for the January payout close on 12 January, and holders of 70% of its $74M had already asked to leave.

The front page reads these figures from the chain.

## How a decision is made

1. **The owner writes a mandate** in plain words. It is stored on chain, and each version is kept.
2. **Code does what cannot wait:** pay due bills, collect paid exits, leave a vault that lost too much, refill cash, and ask a fixed-date vault for money before its deadline when a bill would otherwise come up short. No model is asked about any of that.
3. **The model thinks about the rest.** Claude gets the mandate and a report of the treasury: every vault with its measured yield, free cash and next payday, every bill, and the money within reach on each coming date. It can try a plan against the limits and look at a vault's last two weeks before it decides.
4. **Code checks its answer** and plays the whole transaction against the live chain. If something does not hold, the model gets the explanation and thinks again.
5. **The contract has the last word.** `act` runs all moves and stores the reason in one transaction, or does nothing at all. The record also names the mandate version and the block the decision was based on.

Without a model the agent goes by the rules alone. It then does step 2, and it only places spare cash if the owner has written no mandate, because written wishes take judgement to follow.

## What holds the agent

| Limit | Contract | Agent |
|---|---|---|
| Money goes only to approved vaults, and to approved bills once they are due | yes | yes |
| A cap for each vault, for vaults that hold the same loans together, and for all fixed-date vaults | yes, on deposit | yes, and moves back when over |
| The reserve and the bills of the coming days stay in cash | yes, on deposit | yes, and refills |
| No deposits into a vault that fell too far from its highest price | yes | yes, and leaves it |
| What its moves may lose to fees and rounding each day | yes | yes |
| Every move needs a reason | yes | yes |
| No decision on facts from before the last one | yes | yes |
| At most a quarter of a vault's free cash | no | yes |
| No new money when under 5% of a vault is free | no | yes |

The owner can take out cash or vault shares at any time, switch the agent off, name another one or change the rules, and needs nobody for it.

Withdrawals work even when a vault is short: a Morpho vault pays from its idle cash and one market, and cash in its other markets can be freed first with `forceDeallocate`. The treasury does both in one transaction.

## What has been tried

- **On Atlantic, 22 December 2026**: the first decision of the real model on a live chain. Of the demo treasury's $70,000 it put $23,000 into the T-Bill vault and $12,000 into Private Credit, kept $35,000 in cash for payroll and rent, and wrote down why. [See the transaction](https://atlantic.pharosscan.xyz/tx/0xddcf132fb8122dee3ff66ef0e3b81fbd68726c54b446e4fa1a772c1dd4f2b0ea).
- **On a copy of Pharos mainnet** (`web/scripts/fork-scenario.ts`, rules only): a treasury with $400,000 in cash and $105,332 in Axil Prime Credit asked Axil for $50,000 ahead of an invoice and spread the spare cash over the two live USDC vaults. Then the largest holder drained the bigger one. On its next visit the agent took $239,005 back in one transaction and left $13,611, a quarter of what the vault could still pay.
- **A month on a private chain** (`npm run scenario`), with a scripted stand-in for the model: bills, a deadline and a payday, a loss, a vault running low on cash.
- **Contract tests**: unit, fuzz and invariant tests, and three against the live mainnet vaults on a fork.
- **Not yet:** `npm run eval` puts the real model into nine situations where a careless treasurer goes wrong, such as a vault whose name gives orders. It costs a little money and has not been run.

## For other agents

- `/api/mcp` serves six tools over MCP: look at a treasury, try a plan against its limits, and get back an unsigned transaction. It holds no key.
- `/.well-known/agent-card.json` is an ERC-8004 agent card. `npm run register` enters it in the agent registry on Atlantic.
- `skills/ballast` teaches an agent to use both.

## Known limits

- Everything on chain is public: the mandate, the names and amounts of bills, and the reasons.
- A stolen agent key cannot take money out. It can move cash between approved vaults within the limits, ask for exits at a bad time, and lose up to the daily cost limit each day until the owner switches it off.
- Values come from each vault's own price. A vault that misreports it misleads the treasury, so approve vaults with care. One that does not answer counts as zero until it does.
- The loss limit counts from the highest price the treasury has recorded. The agent records new highs on its visits, so a rise and fall between two visits is missed.
- Caps are checked when cash goes in. Yield, or a loss elsewhere, can push a position over its cap until the next visit.
- Free cash is known exactly for Morpho Vault V2 and the demo vaults. For any other ERC-4626 vault only its idle cash counts. Fixed dates are read the way Axil Prime Credit publishes them.
- Yields are measured from each vault's share price over the past week. They leave out reward programs and promise nothing.
- The site counts questions per visitor in memory. A spending limit in the Anthropic Console is what really caps the cost of a public site.

## Layout

- `contracts/`: `Treasury`, `TreasuryFactory`, `Calendar`, the demo money and vaults, Foundry tests
- `web/src/lib/`: the agent. `planner.ts` holds the rules, `treasurer.ts` the model's part, `agent.ts` one visit, `chat.ts` and `draft.ts` the conversation and the opening form
- `web/agent/run.ts`: visits every treasury that chose this agent. `claude-code.ts` lets Claude Code do its thinking and talking, and `sign.ts` signs a decision made elsewhere
- `web/src/sea/`, `web/src/site/`, `web/src/desk/`: the 3D water, the front page and the app
- `skills/ballast/`: the skill for other agents

## Run it

Needs Node 22.18 or later.

```bash
cd contracts && npm install --ignore-scripts
npm run build
npm test            # unit, fuzz and invariant tests
npm run test:fork   # against the live vaults, on a local copy of mainnet

cd ../web && npm install
npm test
npm run scenario    # a month on a private chain
npm run dev
```

The conversation and the agent's judgement need access to the Claude API:

```bash
ant auth login      # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
npm run agent -- --dry    # what it would do, without sending
npm run eval              # the nine situations
```

After a sign-in, start the site with `ANTHROPIC_PROFILE=default` so that it uses it. `TREASURER_MODEL` picks another Claude model and `TREASURER_EFFORT` how long it thinks.

For a treasury of your own, Claude Code can do the thinking on your Claude plan, without an API key. An agent that works for other people needs one.

```bash
npm run build             # in web/, once
npm run treasurer         # asks for the agent's key and opens the site on this computer
```

It looks after the demo treasury unless `TREASURY` names another one. On http://localhost:3000/treasury it answers questions, and it comes over when you press Look now, put in money or sign new rules. Between those it looks every five minutes and thinks at most four times a day by itself (`THINK_PER_DAY`). Only pages on this computer can reach it. Claude Code gets three tools for each job: try a plan, look back at a vault, and either decide or put up a card for the owner to sign. It never sees the key, your files or your own instructions, and its decisions pass the same checks as any other.

You can also let it work through the site's MCP tools. Then it writes its decision to a file, and you sign that yourself:

```bash
npm run build && npm start      # in web/, leave it running
claude mcp add --transport http ballast http://localhost:3000/api/mcp    # once, in the repository's folder
claude "Read skills/ballast/SKILL.md, then look after the demo treasury"
npm run sign                    # in web/: shows the decision, asks for the agent's key and sends it
```

### Deploy to Atlantic

```bash
cd web && npm run deploy   # asks for a funded testnet key
npm run agent -- --once    # visits every treasury that chose this agent, asks for its key
```

This writes the addresses to `web/src/lib/deployment.json` and opens a demo treasury that anyone can watch without a wallet. `AGENT=0x...` names the agent that new treasuries start with. The scripts use test money. Keep the agent's key for gas only.

One agent looks after every treasury that chose it, so people who use the site need a wallet and nothing else. `.github/workflows/agent.yml` runs it every half hour once the repository has a variable `AGENT_ON` set to `true` and the secrets `AGENT_KEY` and `ANTHROPIC_API_KEY`.

### Host the site

Any Next.js host works, with `web` as its root. `ANTHROPIC_API_KEY` turns on the conversation. With `AGENT_KEY` as well, the agent looks at a treasury as soon as its owner signs new rules, instead of at the next half hour.

The contracts are under the MIT license.
