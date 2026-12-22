// Deploys demo USDC, three demo vaults, the factory and a demo treasury anyone can watch, then writes src/lib/deployment.json.
// Usage: node scripts/deploy.ts [atlantic|local]. AGENT=0x... sets the demo treasury's agent.
// Asks for the key unless DEPLOYER_KEY is set.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { createPublicClient, createWalletClient, formatEther, http, zeroAddress, type Abi, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { factoryAbi, treasuryAbi } from "../src/lib/abi.ts";
import { atlantic } from "../src/lib/chains.ts";
import { withBuffer, type Deployment } from "../src/lib/treasury.ts";
import { readKey } from "./key.ts";

const network = process.argv[2] ?? "atlantic";
if (network !== "atlantic" && network !== "local") throw new Error("Network must be atlantic or local");
// Everything shown is also kept in deploy.log. The key never is.
const log = (text: string) => {
  console.log(text);
  appendFileSync(new URL("../deploy.log", import.meta.url), `${new Date().toISOString()} ${text}\n`);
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

// The whole run costs about 12M gas. Stopping halfway would waste what was spent.
const [balance, fees] = await Promise.all([client.getBalance(account), client.estimateFeesPerGas()]);
const needed = 14_000_000n * fees.maxFeePerGas;
log(`Deployer ${account.address} has ${formatEther(balance)} PHRS, about ${formatEther(needed)} needed`);
if (balance < needed) stop("Not enough PHRS. Nothing was sent.");

const artifact = (file: string, name = file) => {
  const j = JSON.parse(readFileSync(new URL(`../../contracts/out/${file}.sol/${name}.json`, import.meta.url), "utf8"));
  return { abi: j.abi as Abi, bytecode: j.bytecode.object as Hex };
};

async function deploy(name: string, args: unknown[] = []): Promise<Address> {
  const { abi, bytecode } = artifact(name);
  const hash = await wallet.deployContract({ abi, bytecode, args });
  const { contractAddress, status } = await client.waitForTransactionReceipt({ hash });
  if (status !== "success" || !contractAddress) throw new Error(`${name} failed: ${hash}`);
  log(`${name.padEnd(16)} ${contractAddress}`);
  return contractAddress;
}

async function send(address: Address, name: string | Abi, functionName: string, args: unknown[]) {
  const call = { address, abi: typeof name === "string" ? artifact(name).abi : name, functionName, args, account } as const;
  const gas = withBuffer(await client.estimateContractGas(call));
  const hash = await wallet.writeContract({ ...call, chain: atlantic, gas });
  const { status } = await client.waitForTransactionReceipt({ hash });
  if (status !== "success") throw new Error(`${functionName} failed: ${hash}`);
}

const usdc = await deploy("DemoUSDC");
const factory = await deploy("TreasuryFactory", [usdc]);

const file = new URL("../src/lib/deployment.json", import.meta.url);
const agent = (process.env.AGENT ?? (JSON.parse(readFileSync(file, "utf8")) as Partial<Deployment>).agent ?? zeroAddress) as Address;

// Size, rate and lent share differ on purpose, so the planner treats each vault differently.
const plan = [
  { name: "Demo T-Bill Vault", symbol: "dTBILL", size: 100_000n, lent: 60n, rate: 700n, maxBps: 4_000 },
  { name: "Demo Trade Credit Vault", symbol: "dTRADE", size: 80_000n, lent: 70n, rate: 950n, maxBps: 3_000 },
  { name: "Demo Consumer Credit Vault", symbol: "dCONS", size: 60_000n, lent: 97n, rate: 1_400n, maxBps: 2_000 },
];
const vaults = [];
for (const v of plan) {
  const address = await deploy("DemoVault", [usdc, v.name, v.symbol, account.address, v.rate]);
  const amount = v.size * 1_000_000n;
  await send(usdc, "DemoUSDC", "mint", [account.address, amount]);
  await send(usdc, "DemoUSDC", "approve", [address, amount]);
  await send(address, "DemoVault", "deposit", [amount, account.address]);
  await send(address, "DemoVault", "lend", [(amount * v.lent) / 100n]);
  vaults.push({ address, name: v.name, maxBps: v.maxBps });
}

await send(factory, factoryAbi as unknown as Abi, "create", [agent, { minCashBps: 2_000, maxLossBps: 100, dailyCostBps: 10 }]);
const demo = (await client.readContract({ address: factory, abi: factoryAbi, functionName: "createdBy", args: [account.address] }))[0];
for (const v of vaults) await send(demo, treasuryAbi as unknown as Abi, "setVault", [v.address, v.maxBps]);
await send(usdc, "DemoUSDC", "mint", [demo, 20_000_000_000n]);
log(`${"Demo treasury".padEnd(16)} ${demo}`);
if (agent === zeroAddress) log("The demo treasury has no agent. Set AGENT to give it one.");

writeFileSync(
  file,
  JSON.stringify({ chainId: atlantic.id, factory, usdc, vaults, demo, agent }, null, 2) + "\n",
);
log("Wrote src/lib/deployment.json");
