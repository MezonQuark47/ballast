// Local only: runs the agent against the live vaults of Pharos mainnet on an Anvil fork. No model, just the rules.
// Usage: node scripts/fork-scenario.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWalletClient, erc20Abi, erc4626Abi, formatUnits, http, parseEther, type Abi, type Address, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { factoryAbi } from "../src/lib/abi.ts";
import { pharos } from "../src/lib/chains.ts";
import { day, describe } from "../src/lib/brief.ts";
import { DAY } from "../src/lib/facts.ts";
import { plan } from "../src/lib/planner.ts";
import { MOVE_KINDS, openArgs, readDecisions, readTreasury, type Deployment } from "../src/lib/treasury.ts";
import { AGENT_KEY, OWNER_KEY, startAnvil } from "./anvil.ts";

const USDC: Address = "0xC879C018dB60520F4355C26eD1a6D572cdAC1815";
const MORPHO: Address = "0x18573fA18fd17dDfD790B4a5B5b2977aad3b4Efb";
const RESERVOIR: Address = "0x1275671CcbFf43D9A0676F70c22d99A9328a5842";
const ROCKAWAY: Address = "0x047cD0a91E9B92ED979189a6C8A120bf280f02E5";
const BIG_HOLDER: Address = "0x289C204B35859bFb924B9C0759A4FE80f610671c";
/** Axil Prime Credit: private credit that pays once a quarter, and only to those who asked in time. */
const APC: Address = "0xD0428799FbC35557834d33121BA4472692c8908a";
const APC_SHARE: Address = "0xEC47E6f3EF1E7bc8e00F670aC3d5016798Fe44d0";

const { url, chain, stop } = await startAnvil(8546, pharos.id, ["--fork-url", pharos.rpcUrls.default.http[0]]);
process.on("exit", stop);
const wallet = createWalletClient({ chain: pharos, transport: http(url, { timeout: 120_000 }) });
const client = chain as unknown as PublicClient;
const owner = privateKeyToAccount(OWNER_KEY);
const agent = privateKeyToAccount(AGENT_KEY).address;
const usd = (v: bigint) => `$${Number(formatUnits(v, 6)).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const done = async (hash: Hex) => {
  const receipt = await chain.waitForTransactionReceipt({ hash });
  assert.equal(receipt.status, "success", hash);
  return receipt;
};
for (const address of [owner.address, agent, MORPHO, BIG_HOLDER, APC]) await chain.setBalance({ address, value: parseEther("10") });
for (const address of [MORPHO, BIG_HOLDER, APC]) await chain.impersonateAccount({ address });

const { abi, bytecode } = JSON.parse(
  readFileSync(new URL("../../contracts/out/TreasuryFactory.sol/TreasuryFactory.json", import.meta.url), "utf8"),
) as { abi: Abi; bytecode: { object: Hex } };
const factory = (await done(await wallet.deployContract({ account: owner, abi, bytecode: bytecode.object, args: [USDC] }))).contractAddress!;
const d: Deployment = {
  chainId: pharos.id, factory, usdc: USDC, agent,
  // Both RockawayX vaults lend in the same Morpho markets, so they share a cap.
  groups: [{ name: "RockawayX markets", maxBps: 8_000 }],
  vaults: [
    { address: RESERVOIR, name: "RockawayX Reservoir Ecosystem", maxBps: 5_000, group: 1 },
    { address: ROCKAWAY, name: "RockawayX USDC", maxBps: 4_000, group: 1 },
    { address: APC, name: "Axil Prime Credit", maxBps: 3_000, group: 0 },
  ],
};
const file = join(mkdtempSync(join(tmpdir(), "ballast-")), "deployment.json");
writeFileSync(file, JSON.stringify(d));

const now = Number((await chain.getBlock()).timestamp);
const invoice = now + 35 * DAY;
await done(await wallet.writeContract({
  account: owner, address: factory, abi: factoryAbi, functionName: "create",
  args: openArgs(d, agent, {
    limits: { minCashBps: 2_000, maxLossBps: 50, dailyCostBps: 10, maxTermBps: 3_000, billDays: 7 },
    caps: Object.fromEntries(d.vaults.map((v) => [v.address, v.maxBps])), groupCaps: d.groups.map((g) => g.maxBps), mandate: "",
    // More than the cash and the two quick vaults can cover, so part of it has to come from the credit vault.
    bills: [{ to: owner.address, amount: 450_000_000_000n, due: invoice, repeat: 0, label: "Supplier invoice" }],
  }),
}));
const [treasury] = await chain.readContract({ address: factory, abi: factoryAbi, functionName: "createdBy", args: [owner.address] });
// Test cash comes from Morpho's own balance, and the shares from those waiting in the credit vault. No books change.
await done(await wallet.writeContract({ account: MORPHO, address: USDC, abi: erc20Abi, functionName: "transfer", args: [treasury, 400_000_000_000n] }));
await done(await wallet.writeContract({ account: APC, address: APC_SHARE, abi: erc20Abi, functionName: "transfer", args: [treasury, 100_000n * 10n ** 18n] }));

async function show(label: string) {
  const s = await readTreasury(client, d, treasury);
  console.log(`\n${label}: cash ${usd(s.cash)}`);
  for (const v of s.vaults) {
    console.log(v.term
      ? `  ${v.name}: ${usd(v.held)}, ${usd(v.queued)} asked for${v.payout ? `, ask by ${day(v.payout.noticeBy)}, paid ${day(v.payout.payday)}` : ", takes no requests now"}`
      : `  ${v.name}: ${usd(v.held)}, vault can pay ${usd(v.free)}, ${usd(v.reach)} with a forced exit`);
  }
  return s;
}
function runAgent() {
  const r = spawnSync(process.execPath, ["agent/run.ts", "--once"], {
    cwd: new URL("..", import.meta.url), encoding: "utf8",
    env: { ...process.env, TREASURY: treasury, AGENT_KEY, RPC_URL: url, DEPLOYMENT: file, ANTHROPIC_API_KEY: "", ANTHROPIC_BASE_URL: "http://127.0.0.1:9" },
  });
  console.log(r.stdout + r.stderr);
  assert.equal(r.status, 0, "agent failed");
}

const start = await show("Start");
const window = start.vaults[2].payout;
runAgent();
const before = await show("After the first visit");
assert.ok(before.vaults[0].held > 0n && before.vaults[1].held > 0n, "agent skipped a vault");
assert.deepEqual(plan(before).must.map((s) => describe(before, s)), [], "agent did not settle");
if (window && window.payday < invoice) {
  assert.ok(before.exits[0]?.payday === window.payday, "agent did not ask the credit vault in time");
  assert.ok(before.vaults[2].queued >= 40_000_000_000n);
} else console.log("The credit vault takes no requests that would pay before the invoice, so nothing could be asked.");
const [first] = await readDecisions(client, treasury, 1);
console.log(`Reason on chain: ${first.reason}\nMoves: ${first.moves.map((m) => `${MOVE_KINDS[m.kind]} ${usd(m.amount)}`).join(", ")}`);

// The large depositor takes most of the free cash, as it could on mainnet today.
const out = (before.vaults[0].free * 90n) / 100n;
const shares = await chain.readContract({ address: RESERVOIR, abi: erc4626Abi, functionName: "previewWithdraw", args: [out] });
await done(await wallet.writeContract({ account: BIG_HOLDER, address: RESERVOIR, abi: erc4626Abi, functionName: "redeem", args: [shares, BIG_HOLDER, BIG_HOLDER], gas: 3_000_000n }));
await show(`Big holder left with ${usd(out)}`);
runAgent();
const after = await show("After the agent reacted");
assert.ok(after.vaults[0].held < before.vaults[0].held, "agent did not shrink the position");
console.log("\nAll good.");
stop();
process.exit(0);
