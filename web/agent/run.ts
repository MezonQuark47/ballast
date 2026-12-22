// The agent: finds every treasury that chose it and visits them one by one.
// Usage: node agent/run.ts [--dry] [--once]. Asks for the agent's key unless AGENT_KEY is set.
// It thinks with Claude when it finds Anthropic credentials (ANTHROPIC_API_KEY or a sign-in), and goes by the rules alone otherwise.
// TREASURY limits it to one treasury, THINK_PER_ROUND caps how many it may think about each round.
// DEPLOYMENT points at another deployment file, RPC_URL at another node.
import { readFileSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import { createPublicClient, createWalletClient, formatUnits, http, zeroAddress, type Address, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { readKey } from "../scripts/key.ts";
import { visit, type Agent } from "../src/lib/agent.ts";
import { explain } from "../src/lib/refusal.ts";
import { treasuryAbi } from "../src/lib/abi.ts";
import { chainById } from "../src/lib/chains.ts";
import { MODEL, type Brain } from "../src/lib/treasurer.ts";
import { findTreasuries, type Deployment } from "../src/lib/treasury.ts";

const dry = process.argv.includes("--dry");
const once = process.argv.includes("--once") || dry;
const number = (name: string, normal: number) => Number(process.env[name] || normal);
const everyMs = number("EVERY_SECONDS", 300) * 1000;

const deployment = JSON.parse(
  readFileSync(process.env.DEPLOYMENT ?? new URL("../src/lib/deployment.json", import.meta.url), "utf8"),
) as Deployment;
if (!deployment.factory) throw new Error("No deployment found. Run npm run deploy first.");
const chain = chainById(deployment.chainId);
const only = process.env.TREASURY as Address | undefined;
const transport = http(process.env.RPC_URL);
const client = createPublicClient({ chain, transport, pollingInterval: 1_000 }) as PublicClient;
if ((await client.getChainId()) !== chain.id) throw new Error(`RPC is not ${chain.name}`);

const account = dry ? null : privateKeyToAccount(await readKey("AGENT_KEY", console.log, "the agent's"));
if (account) {
  const agent = only ? await client.readContract({ address: only, abi: treasuryAbi, functionName: "agent" }) : deployment.agent;
  if (agent?.toLowerCase() !== account.address.toLowerCase()) {
    console.error(`This key belongs to ${account.address}, but the agent here is ${agent}. Nothing was sent.`);
    process.exit(1);
  }
  console.log(`Agent ${account.address} has ${formatUnits(await client.getBalance(account), 18)} ${chain.nativeCurrency.symbol} for gas`);
}

const agent: Agent = {
  client, deployment,
  wallet: account && createWalletClient({ account, chain, transport }),
  brain: await connect(),
  report: (text) => console.log(`  ${text}`),
  reviewHours: number("REVIEW_HOURS", 24),
  restHours: number("REST_HOURS", 2),
  minThink: number("MIN_THINK", 100),
};

/** Looking the model up costs nothing and shows whether the credentials work. */
async function connect(): Promise<Brain | null> {
  const anthropic = new Anthropic({ maxRetries: 3, timeout: 180_000 });
  try {
    const model = await anthropic.models.retrieve(MODEL);
    console.log(`Thinks with ${model.display_name}`);
    return anthropic;
  } catch (e) {
    const why = e instanceof Anthropic.CredentialsError ? "no Anthropic credentials found"
      : e instanceof Anthropic.AuthenticationError ? "the Anthropic key was not accepted"
      : e instanceof Anthropic.NotFoundError ? `there is no model called ${MODEL}`
      : e instanceof Error ? e.message.split("\n")[0] : "unknown error";
    console.log(`Goes by the rules alone: ${why}`);
    return null;
  }
}

/** One round. A treasury that fails does not hold up the others. */
async function round(): Promise<number> {
  const mine = only ? [only] : await findTreasuries(client, deployment, account?.address ?? deployment.agent ?? zeroAddress);
  console.log(`${new Date().toISOString()} ${mine.length} ${mine.length === 1 ? "treasury" : "treasuries"}`);
  // The demo goes first. Among the others a different one starts each round, so a long list cannot starve its end.
  const demo = mine.filter((t) => t === deployment.demo);
  const rest = mine.filter((t) => t !== deployment.demo);
  const first = rest.length ? Math.floor(Date.now() / 60_000) % rest.length : 0;
  let thoughts = number("THINK_PER_ROUND", 4);
  let failed = 0;
  for (const t of [...demo, ...rest.slice(first), ...rest.slice(0, first)]) {
    console.log(t);
    try {
      const v = await visit({ ...agent, brain: thoughts > 0 ? agent.brain : null, onThink: () => thoughts-- }, t);
      if (v.usage) console.log(`  ${v.usage.calls} model calls, ${v.usage.input + v.usage.cached} tokens in (${v.usage.cached} from cache), ${v.usage.output} out`);
    } catch (e) {
      failed++;
      console.error(`  failed: ${explain(e)}`);
    }
  }
  return failed;
}

for (;;) {
  try {
    if (await round() && once) process.exitCode = 1;
  } catch (e) {
    console.error(`  failed: ${explain(e)}`);
    if (once) process.exit(1);
  }
  if (once) break;
  await new Promise((r) => setTimeout(r, everyMs));
}
