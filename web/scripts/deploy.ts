// Deploys the factory, the demo vaults and a demo treasury anyone can watch, then writes src/lib/deployment.json.
// Usage: node scripts/deploy.ts [atlantic|local]. AGENT=0x... sets the demo treasury's agent.
// Asks for the key unless DEPLOYER_KEY is set. Demo money and vaults that are already on Atlantic are used again.
// If it stops halfway, run it again: it goes on from the last finished step.
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import {
  createPublicClient, createWalletClient, encodeDeployData, formatEther, http, parseAbi, zeroAddress,
  type Abi, type Address, type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { factoryAbi, usdcAbi } from "../src/lib/abi.ts";
import { atlantic } from "../src/lib/chains.ts";
import { CASH, GROUPS, VAULTS, nextWeekday, terms } from "../src/lib/demo.ts";
import { openArgs, withBuffer, type Deployment } from "../src/lib/treasury.ts";
import { readKey } from "./key.ts";

const network = process.argv[2] ?? "atlantic";
if (network !== "atlantic" && network !== "local") throw new Error("Network must be atlantic or local");
const here = (path: string) => new URL(path, import.meta.url);
const file = here(network === "local" ? "../.deploy.local.json" : "../src/lib/deployment.json");
const progressFile = here("../.deploy.progress.json");

// Everything shown is also kept in deploy.log. The key never is.
const log = (text: string) => {
  console.log(text);
  appendFileSync(here("../deploy.log"), `${new Date().toISOString()} ${text}\n`);
};
const stop = (e: unknown): never => {
  log(`Stopped: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
};
process.on("uncaughtException", stop);

log(`Deploy to ${network}`);
const key = await readKey("DEPLOYER_KEY", log).catch(stop);

const transport = http(network === "local" ? "http://127.0.0.1:8545" : undefined);
const client = createPublicClient({ chain: atlantic, transport, pollingInterval: 1_000 });
const account = privateKeyToAccount(key);
const wallet = createWalletClient({ account, chain: atlantic, transport });
if ((await client.getChainId()) !== atlantic.id) throw new Error("Wrong chain");

const old = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) as Partial<Deployment> : {};
const done: Record<string, string> = network === "atlantic" && existsSync(progressFile) ? JSON.parse(readFileSync(progressFile, "utf8")) : {};
if (Object.keys(done).length) log(`Going on from an earlier run: ${Object.keys(done).join(", ")}`);
/** Runs a step once, also across runs. */
async function step(name: string, run: () => Promise<string>): Promise<string> {
  if (!done[name]) {
    done[name] = await run();
    if (network === "atlantic") writeFileSync(progressFile, JSON.stringify(done, null, 2));
  }
  return done[name];
}

const artifact = (name: string) => {
  const j = JSON.parse(readFileSync(here(`../../contracts/out/${name}.sol/${name}.json`), "utf8"));
  return { abi: j.abi as Abi, bytecode: j.bytecode.object as Hex };
};
const demoVaultAbi = parseAbi([
  "function asset() view returns (address)",
  "function owner() view returns (address)",
  "function totalAssets() view returns (uint256)",
  "function lent() view returns (uint256)",
  "function approve(address, uint256) returns (bool)",
  "function deposit(uint256, address) returns (uint256)",
  "function lend(uint256)",
]);

const agent = (process.env.AGENT || old.agent || zeroAddress) as Address;
const money = (n: bigint) => `$${(Number(n) / 1e6).toLocaleString("en-US")}`;

/** A vault from an earlier run can stay if it holds the same play money and we still manage it. */
async function reusable(name: string, usdc: Address): Promise<Address | null> {
  const address = old.vaults?.find((v) => v.name === name)?.address;
  if (!address || !await client.getCode({ address })) return null;
  const v = { address, abi: demoVaultAbi } as const;
  const [asset, owner] = await Promise.all([client.readContract({ ...v, functionName: "asset" }), client.readContract({ ...v, functionName: "owner" })]);
  return asset.toLowerCase() === usdc.toLowerCase() && owner === account.address ? address : null;
}

const usdcBefore = old.usdc && await client.getCode({ address: old.usdc }) ? old.usdc : null;
const kept = new Map<string, Address>();
if (usdcBefore) {
  for (const v of VAULTS) {
    const address = await reusable(v.name, usdcBefore);
    if (address) kept.set(v.name, address);
  }
}

// Pharos charges for the gas limit, and stopping halfway wastes time, so check the whole bill first.
const missing = VAULTS.filter((v) => !kept.has(v.name) && !done[v.name]);
const deployments = [
  ...(done.factory ? [] : [encodeDeployData({ ...artifact("TreasuryFactory"), args: [account.address] })]),
  ...missing.map((v) => encodeDeployData({
    ...artifact(v.term ? "DemoTermVault" : "DemoVault"),
    args: [account.address, v.name, v.symbol, account.address, v.rate, ...(v.term ? [0n] : [])],
  })),
];
let gasNeeded = 3_000_000n;
for (const data of deployments) gasNeeded += await client.estimateGas({ account, data });
const [balance, fees] = await Promise.all([client.getBalance(account), client.estimateFeesPerGas()]);
const needed = gasNeeded * fees.maxFeePerGas;
log(`Deployer ${account.address} has ${formatEther(balance)} PHRS, about ${formatEther(needed)} needed`);
if (balance < needed) stop("Not enough PHRS. Nothing was sent.");

async function deploy(name: string, args: unknown[] = []): Promise<Address> {
  const { abi, bytecode } = artifact(name);
  const hash = await wallet.deployContract({ abi, bytecode, args });
  const { contractAddress, status } = await client.waitForTransactionReceipt({ hash });
  if (status !== "success" || !contractAddress) throw new Error(`${name} failed: ${hash}`);
  log(`${name.padEnd(16)} ${contractAddress}`);
  return contractAddress;
}

async function send(address: Address, abi: Abi | readonly unknown[], functionName: string, args: unknown[]): Promise<Hex> {
  const call = { address, abi: abi as Abi, functionName, args, account } as const;
  const gas = withBuffer(await client.estimateContractGas(call));
  const hash = await wallet.writeContract({ ...call, chain: atlantic, gas });
  const { status } = await client.waitForTransactionReceipt({ hash });
  if (status !== "success") throw new Error(`${functionName} failed: ${hash}`);
  return hash;
}

const usdc = usdcBefore ?? await step("usdc", () => deploy("DemoUSDC")) as Address;
/** Gives an address play money. One mint makes at most 100,000. */
async function fund(to: Address, amount: bigint) {
  for (let left = amount; left > 0n; left -= 100_000_000_000n) {
    await send(usdc, usdcAbi, "mint", [to, left < 100_000_000_000n ? left : 100_000_000_000n]);
  }
}

const factory = await step("factory", () => deploy("TreasuryFactory", [usdc])) as Address;
const now = Number((await client.getBlock()).timestamp);

const vaults: Deployment["vaults"] = [];
for (const v of VAULTS) {
  const address = kept.get(v.name) ?? await step(v.name, () => deploy(
    v.term ? "DemoTermVault" : "DemoVault",
    // Friday noon, so a week's work ends with a payday.
    [usdc, v.name, v.symbol, account.address, v.rate, ...(v.term ? [BigInt(nextWeekday(now, 5, 12))] : [])],
  )) as Address;
  await step(`fill ${v.name}`, async () => {
    const c = { address, abi: demoVaultAbi } as const;
    const total = await client.readContract({ ...c, functionName: "totalAssets" });
    if (total < v.size) {
      const add = v.size - total;
      const have = await client.readContract({ address: usdc, abi: usdcAbi, functionName: "balanceOf", args: [account.address] });
      if (have < add) await fund(account.address, add - have);
      await send(usdc, demoVaultAbi, "approve", [address, add]);
      await send(address, demoVaultAbi, "deposit", [add, account.address]);
    }
    const [size, lent] = await Promise.all([client.readContract({ ...c, functionName: "totalAssets" }), client.readContract({ ...c, functionName: "lent" })]);
    const want = (size * v.lentPercent) / 100n;
    if (want > lent + 1_000_000_000n) await send(address, demoVaultAbi, "lend", [want - lent]);
    log(`${"".padEnd(16)} ${v.name}: ${money(size)}, ${v.lentPercent}% lent out`);
    return "yes";
  });
  vaults.push({ address, name: v.name, maxBps: v.maxBps, group: v.group });
}

const d: Deployment = { chainId: atlantic.id, factory, usdc, vaults, groups: GROUPS, agent };
const caps = Object.fromEntries(vaults.map((v) => [v.address, v.maxBps]));
const demo = await step("demo", async () => {
  await send(factory, factoryAbi, "create", [...openArgs(d, agent, terms(now, caps))]);
  return (await client.readContract({ address: factory, abi: factoryAbi, functionName: "createdBy", args: [account.address] })).at(-1)!;
}) as Address;
await step("cash", async () => {
  await fund(demo, CASH);
  return "yes";
});
log(`${"Demo treasury".padEnd(16)} ${demo}`);
if (agent === zeroAddress) log("The demo treasury has no agent. Set AGENT to give it one.");

writeFileSync(file, `${JSON.stringify({ ...d, demo }, null, 2)}\n`);
if (network === "atlantic") rmSync(progressFile, { force: true });
log(`Wrote ${network === "local" ? ".deploy.local.json" : "src/lib/deployment.json"}, ${formatEther(await client.getBalance(account))} PHRS left`);
