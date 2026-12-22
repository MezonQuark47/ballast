// The agent: finds every treasury that chose it and visits them one by one.
// Usage: node agent/run.ts [--dry] [--once] [--claude-code [--site]]. Asks for the agent's key unless AGENT_KEY is set.
// It thinks with Claude when it finds Anthropic credentials (ANTHROPIC_API_KEY or a sign-in), and goes by the rules alone otherwise.
// With --claude-code it thinks with Claude Code on your own plan, for one treasury and on its rounds at most THINK_PER_DAY times a day.
// --site also opens the built site on this computer (PORT), where the same agent comes when it is called and answers questions.
// TREASURY limits it to one treasury, THINK_PER_ROUND caps how many it may think about each round.
// DEPLOYMENT points at another deployment file, RPC_URL at another node.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { createWalletClient, formatUnits, zeroAddress, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { readKey } from "../scripts/key.ts";
import { visit, visitAloud, type Agent } from "../src/lib/agent.ts";
import { openDesk, type Turn } from "../src/lib/chat.ts";
import { DAY } from "../src/lib/facts.ts";
import { explain } from "../src/lib/refusal.ts";
import { lines } from "../src/lib/stream.ts";
import { treasuryAbi } from "../src/lib/abi.ts";
import { MODEL, decide, type Think } from "../src/lib/treasurer.ts";
import { findTreasuries } from "../src/lib/treasury.ts";
import { plan, talkWithClaudeCode, withClaudeCode } from "./claude-code.ts";
import { serveHere } from "./local.ts";
import { chain, client, deployment, transport } from "./network.ts";

const dry = process.argv.includes("--dry");
const ownPlan = process.argv.includes("--claude-code");
const site = ownPlan && process.argv.includes("--site");
const once = process.argv.includes("--once") || (dry && !site);
const number = (name: string, normal: number) => Number(process.env[name] || normal);
const everyMs = number("EVERY_SECONDS", 300) * 1000;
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

/** Two visits at the same time would decide twice on the same facts, so each one waits for the one before. */
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(job: () => Promise<T>): Promise<T> {
  const mine = queue.then(job);
  queue = mine.catch(() => {});
  return mine;
}

/** One round. A treasury that fails does not hold up the others. Whoever asks for it gets an answer without the usual rest. */
async function round(asked = false): Promise<number> {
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
      const may = asked || mayThink();
      if (!may) console.log(`  It has thought ${perDay} times in a day, so this visit goes by the rules alone`);
      const v = await visit({
        ...agent, think: thoughts > 0 && may ? think : null, onThink: () => { thoughts--; thoughtAt.push(Date.now()); }, ...(asked ? { restHours: 0 } : {}),
      }, t);
      if (v.hash && chain.blockExplorers) console.log(`  ${chain.blockExplorers.default.url}/tx/${v.hash}`);
      if (v.usage) console.log(`  ${v.usage.calls} model calls, ${v.usage.input + v.usage.cached} tokens in (${v.usage.cached} from cache), ${v.usage.output} out`);
    } catch (e) {
      failed++;
      console.error(`  failed: ${explain(e)}`);
    }
  }
  return failed;
}

/** What ended a wait: its time was up, somebody pressed Enter, or the page has just had it look. */
type Why = "time" | "enter" | "page";
/** Set while it waits. Ends the wait early. */
let hurry: ((why: Why) => void) | null = null;
/** Waits for the next round. In a terminal, Enter starts it right away. */
function wait(ms?: number): Promise<Why> {
  return new Promise((done) => {
    const enter = () => hurry?.("enter");
    const timer = ms === undefined ? undefined : setTimeout(() => hurry?.("time"), ms);
    hurry = (why) => {
      hurry = null;
      clearTimeout(timer);
      process.stdin.off("data", enter).pause();
      done(why);
    };
    if (process.stdin.isTTY) process.stdin.once("data", enter).resume();
  });
}

/** Opens the site on this computer. Its pages reach this agent through a door that only the site knows, and the key stays here. */
async function openSite(treasury: Address): Promise<void> {
  const door = await serveHere(async (request) => {
    const { turns } = await request.json() as { turns?: Turn[] };
    return lines(async (send) => {
      if (turns) return talkWithClaudeCode(turns, await openDesk(client, deployment, treasury), send);
      console.log(`${new Date().toISOString()} called from the page`);
      await inTurn(() => visitAloud({ ...agent, restHours: 0, onThink: () => thoughtAt.push(Date.now()) }, treasury, send));
      hurry?.("page");
    });
  });
  const web = new URL("../", import.meta.url), port = String(number("PORT", 3000));
  const env: NodeJS.ProcessEnv = { ...process.env, AGENT_DOOR: door.url, TREASURY: treasury };
  delete env.AGENT_KEY;
  const next = spawn(process.execPath, [fileURLToPath(new URL("node_modules/next/dist/bin/next", web)), "start", "--port", port, "--hostname", "127.0.0.1"], {
    cwd: fileURLToPath(web), env, stdio: ["ignore", "ignore", "inherit"],
  });
  process.once("exit", () => next.kill());
  next.once("exit", () => {
    console.error("The site did not stay open. Close it if it runs in another window, and build it once with npm run build.");
    process.exit(1);
  });
  while (!await fetch(`http://127.0.0.1:${port}/api/duty`).then((r) => r.ok, () => false)) await new Promise((r) => setTimeout(r, 300));
  console.log(`The treasury is open on this computer: http://localhost:${port}/treasury`);
}

if (site) await openSite(only!);
const atHand = process.stdin.isTTY && !once;
const minutes = Math.round(everyMs / 60_000);
let why: Why = "time";
if (site || (atHand && ownPlan)) {
  // The first look moves the most money, so it waits until somebody is there to watch.
  console.log(`\nReady. Press Enter${site ? ", or Look now on the page," : ""} for the first look. After that it looks every ${minutes} minutes.`);
  why = await wait();
}
for (;;) {
  try {
    if (why !== "page" && await inTurn(() => round(why === "enter")) && once) process.exitCode = 1;
  } catch (e) {
    console.error(`  failed: ${explain(e)}`);
    if (once) process.exit(1);
  }
  if (once) break;
  if (atHand) console.log(`Looks again in ${minutes} minutes. Enter makes it look now, Ctrl+C stops it.`);
  why = await wait(everyMs);
}
