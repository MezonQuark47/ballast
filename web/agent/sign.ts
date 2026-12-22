// Signs and sends a decision that somebody else made for the agent, such as Claude Code with the tools of /api/mcp.
// Usage: node agent/sign.ts [--dry] [file]. Reads decision.json unless another file is named:
//   { "treasury": "0x...", "block": 123, "moves": [{ "do": "deposit", "vault": "v1", "usd": 500 }], "reason": "..." }
// The decision is checked and shown first. Then it asks for the agent's key, unless AGENT_KEY is set.
// DEPLOYMENT and RPC_URL work as they do for run.ts.
import { readFileSync } from "node:fs";
import { BaseError, createWalletClient, isAddress, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { readKey } from "../scripts/key.ts";
import { treasuryAbi } from "../src/lib/abi.ts";
import { send } from "../src/lib/agent.ts";
import { say } from "../src/lib/brief.ts";
import { prepare } from "../src/lib/decision.ts";
import { totalOf } from "../src/lib/facts.ts";
import { ago } from "../src/lib/format.ts";
import { explain } from "../src/lib/refusal.ts";
import { lastDecision, readTreasury } from "../src/lib/treasury.ts";
import { chain, client, deployment, transport } from "./network.ts";

type Written = { treasury?: string; block: number; moves: unknown; reason: string };

function read(): Written {
  const file = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? new URL("../decision.json", import.meta.url);
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    throw new Error("There is no decision to sign. The agent writes it to web/decision.json.");
  }
  const d = JSON.parse(text.replace(/^\uFEFF/, "")) as Partial<Written>;
  if (!Number.isSafeInteger(d.block) || d.block! < 1) throw new Error("The decision does not say which block it was based on.");
  if (typeof d.reason !== "string" || !d.reason.trim()) throw new Error("The decision has no reason.");
  return d as Written;
}

async function run() {
  const d = read();
  const address = d.treasury ?? deployment.demo;
  if (!address || !isAddress(address, { strict: false })) throw new Error("The decision does not name a treasury.");
  const f = await readTreasury(client, deployment, address as Address);
  if (d.block > f.block) throw new Error(`Block ${d.block} does not exist yet. The last one is ${f.block}.`);
  const [{ timestamp }, last, rewritten] = await Promise.all([
    client.getBlock({ blockNumber: BigInt(d.block) }),
    lastDecision(client, f.address),
    f.mandateVersion ? client.readContract({ address: f.address, abi: treasuryAbi, functionName: "mandateBlocks", args: [BigInt(f.mandateVersion - 1)] }) : 0,
  ]);
  if (last && last.madeBlock > d.block) throw new Error("This decision is already on chain, or a newer one is. The agent has to look again.");
  if (rewritten > d.block) throw new Error("The owner has rewritten the instructions since this was decided. The agent has to look again.");
  const { call, does } = await prepare(client, f, f.agent, d.moves, d.reason, d.block);

  console.log(`Treasury ${f.address}: ${say(totalOf(f))} in all, ${say(f.cash)} in cash`);
  console.log(`Based on block ${d.block}, ${ago(f.now - Number(timestamp)).toLowerCase()}`);
  for (const line of does.length ? does : ["Nothing moves, only the reason is recorded"]) console.log(`  ${line}`);
  console.log(`Reason: ${call.args[2]}\n`);
  if (process.argv.includes("--dry")) return;

  if (!process.env.AGENT_KEY) console.log("The key sends this. Press Ctrl+C to leave it.");
  const account = privateKeyToAccount(await readKey("AGENT_KEY", console.log, "the agent's"));
  if (account.address.toLowerCase() !== f.agent.toLowerCase()) {
    throw new Error(`This key belongs to ${account.address}, but the agent here is ${f.agent}. Nothing was sent.`);
  }
  // Typing the key takes a while, so the gas is estimated again. That also tries the transaction once more.
  const hash = await send({ client, wallet: createWalletClient({ account, chain, transport }), report: console.log }, call, 0n);
  if (chain.blockExplorers) console.log(`${chain.blockExplorers.default.url}/tx/${hash}`);
}

await run().catch((e) => {
  console.error(e instanceof BaseError ? explain(e) : e instanceof SyntaxError ? "The decision is not valid JSON." : (e as Error).message);
  process.exitCode = 1;
});
