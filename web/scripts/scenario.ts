// Local only: a month in the life of the demo treasury on a private chain, with a scripted model in place of Claude.
// Usage: node scripts/scenario.ts [--keep]. With --keep the chain stays up afterwards, so the site can be opened on it.
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { parseAbi, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { treasuryAbi } from "../src/lib/abi.ts";
import { DAY, totalOf } from "../src/lib/facts.ts";
import { MOVE_KINDS, readDecisions, readTreasury, type Deployment } from "../src/lib/treasury.ts";
import { AGENT_KEY, OWNER_KEY, startAnvil } from "./anvil.ts";

type Move = { do: string; vault: string; usd: number };
const web = new URL("..", import.meta.url);
const usd = (v: bigint) => `$${(Number(v) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

// The stand-in for the model: tries the plan first, then decides. It answers in the shape of the Messages API.
let plan: { moves: Move[]; reason: string } = { moves: [], reason: "Nothing would improve today." };
let asked = 0;
let lastBrief = "";
const server = createServer(async (req, res) => {
  const json = (body: unknown, status = 200) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (req.url?.startsWith("/v1/models/")) return json({ type: "model", id: "scripted", display_name: "a scripted model", created_at: "2026-01-01T00:00:00Z" });
  let text = "";
  for await (const part of req) text += part;
  const body = JSON.parse(text) as { messages: { role: string; content: unknown }[] };
  asked++;
  if (body.messages.length === 1) lastBrief = String(body.messages[0].content);
  const tried = body.messages.length > 1;
  json({
    id: `msg_${asked}`, type: "message", role: "assistant", model: "scripted", stop_reason: "tool_use", stop_sequence: null,
    content: [{ type: "tool_use", id: `toolu_${asked}`, name: tried ? "decide" : "check_plan", input: tried ? plan : { moves: plan.moves } }],
    usage: { input_tokens: 1000, output_tokens: 100, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
  });
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const brainUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

const { url, chain, wallet, stop } = await startAnvil();
process.on("exit", stop);
const owner = privateKeyToAccount(OWNER_KEY);
const agent = privateKeyToAccount(AGENT_KEY);

function run(script: string[], env: Record<string, string>): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, script, { cwd: web, env: { ...process.env, ...env } });
    let out = "";
    child.stdout.on("data", (x) => { out += x; });
    child.stderr.on("data", (x) => { out += x; });
    child.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(out))));
  });
}

console.log("Deploying");
console.log((await run(["scripts/deploy.ts", "local"], { DEPLOYER_KEY: OWNER_KEY, AGENT: agent.address })).replace(/^/gm, "  "));
const file = new URL("../.deploy.local.json", import.meta.url);
const d = JSON.parse(readFileSync(file, "utf8")) as Deployment;
const treasury = d.demo!;
const client = chain as unknown as PublicClient;
const vault = (name: string) => d.vaults.find((v) => v.name.includes(name))!.address;
const demoVault = parseAbi(["function writeOff(uint256)", "function lend(uint256)", "function freeLiquidity() view returns (uint256)"]);
const byOwner = async (address: `0x${string}`, functionName: "writeOff" | "lend", amount: bigint) => {
  const hash = await wallet.writeContract({ account: owner, address, abi: demoVault, functionName, args: [amount] });
  assert.equal((await chain.waitForTransactionReceipt({ hash })).status, "success");
};

async function tend(label: string, next: Partial<typeof plan> = {}) {
  plan = { moves: next.moves ?? [], reason: next.reason ?? "Nothing would improve today." };
  const before = asked;
  const out = await run(["agent/run.ts", "--once"], {
    AGENT_KEY, RPC_URL: url, DEPLOYMENT: fileURLToPath(file), ANTHROPIC_BASE_URL: brainUrl, ANTHROPIC_API_KEY: "local", TREASURY: "",
  });
  const s = await readTreasury(client, d, treasury);
  console.log(`\n${label} (${new Date(s.now * 1000).toISOString().slice(0, 16)})\n${out.trim().replace(/^/gm, "  ")}`);
  console.log(`  -> cash ${usd(s.cash)}, ${s.vaults.map((v) => `${v.name.replace(/Demo | Vault/g, "")} ${usd(v.held)}${v.queued ? ` (${usd(v.queued)} leaving)` : ""}`).join(", ")}, total ${usd(totalOf(s))}`);
  const [last] = await readDecisions(client, treasury, 1);
  return { s, out, last, thought: asked > before };
}
const pass = async (seconds: number) => {
  await chain.increaseTime({ seconds });
  await chain.mine({ blocks: 1 });
};
const kinds = (x: Awaited<ReturnType<typeof tend>>) => x.last.moves.map((m) => MOVE_KINDS[m.kind]);

// 1. The first look: cash is spread by the model, inside the limits.
let r = await tend("First visit", {
  moves: [{ do: "deposit", vault: "v1", usd: 22_000 }, { do: "deposit", vault: "v2", usd: 10_000 }, { do: "deposit", vault: "v4", usd: 11_000 }],
  reason: "Payroll and rent for the coming two weeks stay in cash. Most savings go where they can be reached any day, and $11,000 goes into private credit until it is needed.",
});
assert.equal(r.thought, true);
assert.deepEqual(kinds(r), ["Deposit", "Deposit", "Deposit"]);
assert.match(r.last.reason!, /Payroll and rent/);
assert.match(lastBrief, /No consumer loans/);
assert.equal(r.last.mandate, 1);

// 2. Nothing has changed, so nobody is asked and nothing is sent.
const count = r.last.id;
r = await tend("Right after");
assert.equal(r.thought, false);
assert.equal(r.last.id, count);

// 3. Bills come due over the next two weeks and are paid on the first visit after.
const firstBill = Math.min(...r.s.bills.map((b) => b.due));
await pass(firstBill - r.s.now + 60);
r = await tend("The forwarder's day");
assert.ok(kinds(r).includes("Bill"));

// 4. A plan that breaks a cap is refused before it is sent, and the scripted model has no better idea, so the rules take over.
await pass(DAY);
r = await tend("A greedy plan", { moves: [{ do: "deposit", vault: "v1", usd: 30_000 }], reason: "More yield." });
assert.match(r.out, /Has to think again/);
assert.match(r.out, /did not reach a decision/);

// 5. The safest vault books a loss. The code leaves it whatever the model thinks.
await byOwner(vault("T-Bill"), "writeOff", 6_000_000_000n);
await pass(3 * 3600);
r = await tend("A loss at the T-Bill vault", { reason: "The T-Bill vault lost more than you accept, so everything there came back to cash." });
assert.equal(r.s.vaults[0].held, 0n);
assert.ok(kinds(r).includes("Pull"));

// 6. The model asks the fixed-date vault for money, and it is collected on payday.
await pass(DAY);
r = await tend("Asking for an exit", { moves: [{ do: "ask_exit", vault: "v4", usd: 6_000 }], reason: "Rent and payroll fall in the same week, so $6,000 should come back on the next payday." });
assert.ok(kinds(r).includes("Exit asked"));
const payday = r.s.exits[0].payday!;
assert.ok(payday > r.s.now);
await pass(payday - r.s.now + 60);
r = await tend("Payday");
assert.ok(kinds(r).includes("Exit paid"));
assert.equal(r.s.exits.length, 0);

// 7. The free cash of a vault dries up. The position shrinks before the door closes.
const trade = vault("Trade");
const free = await chain.readContract({ address: trade, abi: demoVault, functionName: "freeLiquidity" });
await byOwner(trade, "lend", free - 14_000_000_000n);
await pass(3 * 3600);
r = await tend("Trade credit runs low on cash", { reason: "Trade credit has little cash left, so part of the money came back while the door is open." });
assert.ok(kinds(r).includes("Pull"));
assert.ok(r.s.vaults[1].held * 4n <= r.s.vaults[1].free + 10_000_000n);

// 8. Somebody else decides, such as Claude Code. The agent's key signs it once, and only while the owner's words are the same.
const written = fileURLToPath(new URL("../.deploy.decision.json", import.meta.url));
const sign = (block: number) => {
  writeFileSync(written, JSON.stringify({ block, moves: [{ do: "pull", vault: "v2", usd: 500 }], reason: "$500 more in cash for a small repair." }));
  return run(["agent/sign.ts", written], { AGENT_KEY, RPC_URL: url, DEPLOYMENT: fileURLToPath(file) });
};
console.log(`\nA decision made elsewhere\n${(await sign(r.s.block)).trim().replace(/^/gm, "  ")}`);
const [signed] = await readDecisions(client, treasury, 1);
assert.deepEqual([signed.byAgent, signed.seenBlock, signed.reason], [true, r.s.block, "$500 more in cash for a small repair."]);
assert.equal(MOVE_KINDS[signed.moves[0].kind], "Pull");
await assert.rejects(sign(r.s.block), /already on chain/);
const before = (await readTreasury(client, d, treasury)).block;
const hash = await wallet.writeContract({ account: owner, address: treasury, abi: treasuryAbi, functionName: "setMandate", args: ["Everything stays in cash."] });
assert.equal((await chain.waitForTransactionReceipt({ hash })).status, "success");
await assert.rejects(sign(before), /rewritten the instructions/);

console.log(`\nAll good. ${signed.id + 1} decisions, ${asked} questions to the model.`);
server.close();
if (process.argv.includes("--keep")) {
  console.log(`The chain stays up at ${url}. Press Ctrl+C to stop it.`);
  await new Promise(() => {});
}
stop();
process.exit(0);
