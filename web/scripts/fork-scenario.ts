// Local only: runs the agent against the live Morpho vaults on an Anvil fork of Pharos mainnet.
// Start Anvil first: anvil --fork-url https://rpc.pharos.xyz --chain-id 1672 --block-time 1
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createTestClient, createWalletClient, erc20Abi, erc4626Abi, formatUnits, http, parseEther, publicActions,
  type Abi, type Address, type Hex, type PublicClient,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { factoryAbi, treasuryAbi } from "../src/lib/abi.ts";
import { pharos } from "../src/lib/chains.ts";
import { plan } from "../src/lib/planner.ts";
import { readTreasury, type Deployment } from "../src/lib/treasury.ts";

const RPC = "http://127.0.0.1:8545";
const USDC: Address = "0xC879C018dB60520F4355C26eD1a6D572cdAC1815";
const MORPHO: Address = "0x18573fA18fd17dDfD790B4a5B5b2977aad3b4Efb";
const RESERVOIR: Address = "0x1275671CcbFf43D9A0676F70c22d99A9328a5842";
const BIG_HOLDER: Address = "0x289C204B35859bFb924B9C0759A4FE80f610671c";

const transport = http(RPC, { timeout: 120_000 });
const chain = createTestClient({ mode: "anvil", chain: pharos, transport, pollingInterval: 200 }).extend(publicActions);
const wallet = createWalletClient({ chain: pharos, transport });
const agentKey = generatePrivateKey();
const agent = privateKeyToAccount(agentKey).address;
const owner = privateKeyToAccount(generatePrivateKey()).address;
const usd = (v: bigint) => `$${Number(formatUnits(v, 6)).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const done = async (hash: Hex) => {
  const receipt = await chain.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(hash);
  return receipt;
};
for (const address of [owner, agent, MORPHO, BIG_HOLDER]) await chain.setBalance({ address, value: parseEther("10") });
for (const address of [owner, MORPHO, BIG_HOLDER]) await chain.impersonateAccount({ address });

const { abi, bytecode } = JSON.parse(
  readFileSync(new URL("../../contracts/out/TreasuryFactory.sol/TreasuryFactory.json", import.meta.url), "utf8"),
) as { abi: Abi; bytecode: { object: Hex } };
const factory = (await done(await wallet.deployContract({ account: owner, abi, bytecode: bytecode.object, args: [USDC] }))).contractAddress!;
const d: Deployment = {
  chainId: pharos.id, factory, usdc: USDC,
  vaults: [
    { address: RESERVOIR, name: "RockawayX Reservoir Ecosystem", maxBps: 5_000 },
    { address: "0x047cD0a91E9B92ED979189a6C8A120bf280f02E5", name: "RockawayX USDC", maxBps: 4_000 },
  ],
};
const file = join(mkdtempSync(join(tmpdir(), "ballast-")), "deployment.json");
writeFileSync(file, JSON.stringify(d));

await done(await wallet.writeContract({ account: owner, address: factory, abi: factoryAbi, functionName: "create", args: [agent, { minCashBps: 2_000, maxLossBps: 50, dailyCostBps: 10 }] }));
const [treasury] = await chain.readContract({ address: factory, abi: factoryAbi, functionName: "createdBy", args: [owner] });
for (const v of d.vaults) {
  await done(await wallet.writeContract({ account: owner, address: treasury, abi: treasuryAbi, functionName: "setVault", args: [v.address, v.maxBps] }));
}
// Test cash comes from Morpho's own balance. Its books do not change, so free cash reads the same.
await done(await wallet.writeContract({ account: MORPHO, address: USDC, abi: erc20Abi, functionName: "transfer", args: [treasury, 400_000_000_000n] }));

async function show(label: string) {
  const s = await readTreasury(chain as unknown as PublicClient, d, treasury);
  console.log(`\n${label}: cash ${usd(s.cash)}`);
  for (const v of s.vaults) console.log(`  ${v.name}: held ${usd(v.held)}, free ${usd(v.free)}, ${usd(v.reach)} with a forced exit`);
  return s;
}
function runAgent() {
  const r = spawnSync(process.execPath, ["agent/run.ts", "--once"], {
    cwd: new URL("..", import.meta.url), encoding: "utf8",
    env: { ...process.env, TREASURY: treasury, AGENT_KEY: agentKey, RPC_URL: RPC, DEPLOYMENT: file },
  });
  console.log(r.stdout + r.stderr);
  if (r.status !== 0) throw new Error("agent failed");
}

await show("Start");
runAgent();
const before = await show("After the agent spread cash");
if (before.vaults.some((v) => v.held === 0n)) throw new Error("agent skipped a vault");
if (plan(before).actions.length) throw new Error("agent did not settle");

// The large depositor takes most of the free cash, as it could on mainnet today.
const out = (before.vaults[0].free * 90n) / 100n;
const shares = await chain.readContract({ address: RESERVOIR, abi: erc4626Abi, functionName: "previewWithdraw", args: [out] });
await done(await wallet.writeContract({ account: BIG_HOLDER, address: RESERVOIR, abi: erc4626Abi, functionName: "redeem", args: [shares, BIG_HOLDER, BIG_HOLDER], gas: 3_000_000n }));
await show(`Big holder left with ${usd(out)}`);
runAgent();
const after = await show("After the agent reacted");
if (after.vaults[0].held >= before.vaults[0].held) throw new Error("agent did not shrink the position");
