// The agent: finds every treasury that chose it and visits them one by one.
// Usage: node agent/run.ts [--dry] [--once] [--claude-code]. Asks for the agent's key unless AGENT_KEY is set.
// It thinks with Claude when it finds Anthropic credentials (ANTHROPIC_API_KEY or a sign-in), and goes by the rules alone otherwise.
// With --claude-code it thinks with Claude Code on your own plan, for one treasury and at most THINK_PER_DAY times a day.
// TREASURY limits it to one treasury, THINK_PER_ROUND caps how many it may think about each round.
// DEPLOYMENT points at another deployment file, RPC_URL at another node.
import Anthropic from "@anthropic-ai/sdk";
import { createWalletClient, formatUnits, zeroAddress, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { readKey } from "../scripts/key.ts";
import { visit, type Agent } from "../src/lib/agent.ts";
import { DAY } from "../src/lib/facts.ts";
import { explain } from "../src/lib/refusal.ts";
import { treasuryAbi } from "../src/lib/abi.ts";
import { MODEL, decide, type Think } from "../src/lib/treasurer.ts";
import { findTreasuries } from "../src/lib/treasury.ts";
import { plan, withClaudeCode } from "./claude-code.ts";
import { chain, client, deployment, transport } from "./network.ts";

const dry = process.argv.includes("--dry");
const once = process.argv.includes("--once") || dry;
const number = (name: string, normal: number) => Number(process.env[name] || normal);
const everyMs = number("EVERY_SECONDS", 300) * 1000;
const ownPlan = process.argv.includes("--claude-code");
const only = (process.env.TREASURY || (ownPlan ? deployment.demo : null)) as Address | null;
const think = await connect();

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
  think,
  report: (text) => console.log(`  ${text}`),
  reviewHours: number("REVIEW_HOURS", 24),
  restHours: number("REST_HOURS", 2),
  minThink: number("MIN_THINK", 100),
};

/** Looking the model up costs nothing and shows whether the credentials work. */
async function connect(): Promise<Think | null> {
  if (ownPlan) {
    try {
      if (!only) throw new Error("Your plan is for your own treasury. Name it with TREASURY=0x...");
      console.log(`Thinks with Claude Code on your ${await plan()} plan`);
      return withClaudeCode();
    } catch (e) {
      console.error((e as Error).message);
      process.exit(1);
    }
  }
  const anthropic = new Anthropic({ maxRetries: 3, timeout: 180_000 });
  try {
    const model = await anthropic.models.retrieve(MODEL);
    console.log(`Thinks with ${model.display_name}`);
    return decide.bind(null, anthropic);
  } catch (e) {
    const why = e instanceof Anthropic.CredentialsError ? "no Anthropic credentials found"
      : e instanceof Anthropic.AuthenticationError ? "the Anthropic key was not accepted"
      : e instanceof Anthropic.NotFoundError ? `there is no model called ${MODEL}`
      : e instanceof Error ? e.message.split("\n")[0] : "unknown error";
    console.log(`Goes by the rules alone: ${why}`);
    return null;
  }
}

/** When it thought in the last day. Your own plan is there for your own work first, so the agent takes only a few turns of it. */
const thoughtAt: number[] = [];
const perDay = number("THINK_PER_DAY", ownPlan ? 4 : Infinity);
const mayThink = () => thoughtAt.filter((t) => t > Date.now() - DAY * 1000).length < perDay;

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
      if (!mayThink()) console.log(`  It has thought ${perDay} times in a day, so this visit goes by the rules alone`);
      const v = await visit({ ...agent, think: thoughts > 0 && mayThink() ? think : null, onThink: () => { thoughts--; thoughtAt.push(Date.now()); } }, t);
      if (v.hash && chain.blockExplorers) console.log(`  ${chain.blockExplorers.default.url}/tx/${v.hash}`);
      if (v.usage) console.log(`  ${v.usage.calls} model calls, ${v.usage.input + v.usage.cached} tokens in (${v.usage.cached} from cache), ${v.usage.output} out`);
    } catch (e) {
      failed++;
      console.error(`  failed: ${explain(e)}`);
    }
  }
  return failed;
}

/** Waits for the next round. In a terminal, Enter starts it right away. */
function wait(ms?: number): Promise<void> {
  return new Promise((done) => {
    const go = () => {
      clearTimeout(timer);
      process.stdin.off("data", go).pause();
      done();
    };
    const timer = ms === undefined ? undefined : setTimeout(go, ms);
    if (process.stdin.isTTY) process.stdin.once("data", go).resume();
  });
}

const atHand = process.stdin.isTTY && !once;
if (atHand && ownPlan) {
  console.log("\nReady. Press Enter to let it look at the treasury.");
  await wait();
}
for (;;) {
  try {
    if (await round() && once) process.exitCode = 1;
  } catch (e) {
    console.error(`  failed: ${explain(e)}`);
    if (once) process.exit(1);
  }
  if (once) break;
  if (atHand) console.log(`Looks again in ${Math.round(everyMs / 60_000)} minutes. Enter makes it look now, Ctrl+C stops it.`);
  await wait(everyMs);
}
