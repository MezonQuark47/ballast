// The agent: finds every treasury that chose it, plans, and sends the moves with its own key.
// Usage: node agent/run.ts [--dry] [--once]. Asks for the key unless AGENT_KEY is set.
// TREASURY limits it to one treasury.
// DEPLOYMENT points at another deployment file, RPC_URL at another node.
import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, formatUnits, http, zeroAddress, type Address, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { treasuryAbi } from "../src/lib/abi.ts";
import { chainById } from "../src/lib/chains.ts";
import { plan } from "../src/lib/planner.ts";
import { readKey } from "../scripts/key.ts";
import { findTreasuries, readTreasury, toCall, withBuffer, type Deployment } from "../src/lib/treasury.ts";

const dry = process.argv.includes("--dry");
const once = process.argv.includes("--once") || dry;
const everyMs = Number(process.env.EVERY_SECONDS ?? 300) * 1000;

const deployment = JSON.parse(
  readFileSync(process.env.DEPLOYMENT ?? new URL("../src/lib/deployment.json", import.meta.url), "utf8"),
) as Deployment;
if (!deployment.factory) throw new Error("No deployment found. Run npm run deploy first.");
const chain = chainById(deployment.chainId);
const only = process.env.TREASURY as Address | undefined;
const transport = http(process.env.RPC_URL);
const client = createPublicClient({ chain, transport, pollingInterval: 1_000 }) as PublicClient;
const usd = (v: bigint) => `$${Number(formatUnits(v, 6)).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

/** One round. A treasury that fails does not hold up the others. */
async function round() {
  const mine = only ? [only] : await findTreasuries(client, deployment, account?.address ?? deployment.agent ?? zeroAddress);
  console.log(`${new Date().toISOString()} ${mine.length} ${mine.length === 1 ? "treasury" : "treasuries"}`);
  // A different one goes first each round, so a long list cannot starve its end.
  const first = mine.length ? Math.floor(Date.now() / 60_000) % mine.length : 0;
  let failed = 0;
  for (const t of [...mine.slice(first), ...mine.slice(0, first)]) {
    try {
      await tend(t);
    } catch (e) {
      failed++;
      console.error("  failed:", e instanceof Error ? e.message.split("\n")[0] : e);
    }
  }
  return failed;
}

async function tend(treasury: Address) {
  const state = await readTreasury(client, deployment, treasury);
  const p = plan(state);
  console.log(`${treasury} total ${usd(p.total)}, cash ${usd(state.cash)}`);
  for (const n of p.notes) console.log(`  note     ${n.name}: ${n.text}`);
  if (!p.actions.length) console.log("  nothing to do");
  if (p.checkpoint && account) {
    console.log("  recording new share price highs");
    if (!await send({ address: treasury, abi: treasuryAbi, functionName: "checkpoint" })) return;
  }
  for (const a of p.actions) {
    console.log(`  ${a.kind.padEnd(8)} ${usd(a.amount)} ${a.name}: ${a.reason}${a.steps.length ? " (forced exit)" : ""}`);
    if (!account) continue;
    if (!await send(await toCall(client, treasury, a))) return; // plan again from fresh state
  }
}

async function send(call: Parameters<typeof client.estimateContractGas>[0]) {
  const wallet = createWalletClient({ account: account!, chain, transport });
  const gas = withBuffer(await client.estimateContractGas({ ...call, account: account! }));
  const hash = await wallet.writeContract({ ...call, gas } as Parameters<typeof wallet.writeContract>[0]);
  const { status } = await client.waitForTransactionReceipt({ hash });
  console.log(`  ${status}  ${hash}`);
  return status === "success";
}

if ((await client.getChainId()) !== chain.id) throw new Error(`RPC is not ${chain.name}`);

const account = dry ? null : privateKeyToAccount(await readKey("AGENT_KEY", console.log, "the agent's"));
if (account) {
  const agent = only ? (await readTreasury(client, deployment, only)).agent : deployment.agent;
  if (agent?.toLowerCase() !== account.address.toLowerCase()) {
    console.error(`This key belongs to ${account.address}, but the agent here is ${agent}. Nothing was sent.`);
    process.exit(1);
  }
  console.log(`Agent ${account.address} has ${formatUnits(await client.getBalance(account), 18)} ${chain.nativeCurrency.symbol} for gas`);
}

for (;;) {
  try {
    if (await round() && once) process.exitCode = 1;
  } catch (e) {
    console.error("  failed:", e instanceof Error ? e.message.split("\n")[0] : e);
    if (once) process.exit(1);
  }
  if (once) break;
  await new Promise((r) => setTimeout(r, everyMs));
}
