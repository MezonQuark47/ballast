// The agent: reads a treasury, plans, and sends the moves with its own key.
// Usage: TREASURY=0x... AGENT_KEY=0x... node agent/run.ts [--dry] [--once]
import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, formatUnits, http, type Address, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { atlantic } from "../src/lib/chains.ts";
import { plan } from "../src/lib/planner.ts";
import { readTreasury, toCall, withBuffer, type Deployment } from "../src/lib/treasury.ts";

const dry = process.argv.includes("--dry");
const once = process.argv.includes("--once") || dry;
const everyMs = Number(process.env.EVERY_SECONDS ?? 300) * 1000;
const treasury = process.env.TREASURY as Address | undefined;
const key = process.env.AGENT_KEY as Hex | undefined;
if (!treasury) throw new Error("Set TREASURY");
if (!dry && !key) throw new Error("Set AGENT_KEY, or use --dry");

const deployment = JSON.parse(
  readFileSync(new URL("../src/lib/deployment.json", import.meta.url), "utf8"),
) as Deployment;
const transport = http(process.env.RPC_URL);
const client = createPublicClient({ chain: atlantic, transport, pollingInterval: 1_000 }) as PublicClient;
const usd = (v: bigint) => `$${Number(formatUnits(v, 6)).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

async function tick() {
  const state = await readTreasury(client, deployment, treasury!);
  const p = plan(state);
  console.log(`${new Date().toISOString()} total ${usd(p.total)}, cash ${usd(state.cash)}`);
  for (const n of p.notes) console.log(`  note     ${n.name}: ${n.text}`);
  if (!p.actions.length) console.log("  nothing to do");
  for (const a of p.actions) {
    console.log(`  ${a.kind.padEnd(8)} ${usd(a.amount)} ${a.name}: ${a.reason}`);
    if (dry) continue;
    const account = privateKeyToAccount(key!);
    const wallet = createWalletClient({ account, chain: atlantic, transport });
    const call = await toCall(client, treasury!, a);
    const gas = withBuffer(await client.estimateContractGas({ ...call, account }));
    const hash = await wallet.writeContract({ ...call, gas });
    const { status } = await client.waitForTransactionReceipt({ hash });
    console.log(`  ${status}  ${hash}`);
    if (status !== "success") return; // plan again from fresh state
  }
}

for (;;) {
  try {
    await tick();
  } catch (e) {
    console.error("  failed:", e instanceof Error ? e.message.split("\n")[0] : e);
    if (once) process.exit(1);
  }
  if (once) break;
  await new Promise((r) => setTimeout(r, everyMs));
}
