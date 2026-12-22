// Deploys demo USDC, three demo vaults and the factory, then writes src/lib/deployment.json.
// Usage: node scripts/deploy.ts [atlantic|local]. Asks for the key unless DEPLOYER_KEY is set.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { createPublicClient, createWalletClient, formatEther, http, type Abi, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { atlantic } from "../src/lib/chains.ts";
import { withBuffer } from "../src/lib/treasury.ts";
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

// The whole run costs about 7.4M gas. Stopping halfway would waste what was spent.
const [balance, gasPrice] = await Promise.all([client.getBalance(account), client.getGasPrice()]);
const needed = 8_500_000n * gasPrice;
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

async function send(address: Address, name: string, functionName: string, args: unknown[]) {
  const call = { address, abi: artifact(name).abi, functionName, args, account } as const;
  const gas = withBuffer(await client.estimateContractGas(call));
  const hash = await wallet.writeContract({ ...call, chain: atlantic, gas });
  const { status } = await client.waitForTransactionReceipt({ hash });
  if (status !== "success") throw new Error(`${functionName} failed: ${hash}`);
}

const usdc = await deploy("DemoUSDC");
const factory = await deploy("TreasuryFactory", [usdc]);

// Size and lent share differ on purpose, so the planner treats each vault differently.
const plan = [
  { name: "Demo T-Bill Vault", symbol: "dTBILL", size: 100_000n, lent: 35n, maxBps: 4_000 },
  { name: "Demo Trade Credit Vault", symbol: "dTRADE", size: 80_000n, lent: 72n, maxBps: 3_000 },
  { name: "Demo Consumer Credit Vault", symbol: "dCONS", size: 60_000n, lent: 97n, maxBps: 2_000 },
];
const vaults = [];
for (const v of plan) {
  const address = await deploy("DemoVault", [usdc, v.name, v.symbol, account.address]);
  const amount = v.size * 1_000_000n;
  await send(usdc, "DemoUSDC", "mint", [account.address, amount]);
  await send(usdc, "DemoUSDC", "approve", [address, amount]);
  await send(address, "DemoVault", "deposit", [amount, account.address]);
  await send(address, "DemoVault", "lend", [(amount * v.lent) / 100n]);
  vaults.push({ address, name: v.name, maxBps: v.maxBps });
}

writeFileSync(
  new URL("../src/lib/deployment.json", import.meta.url),
  JSON.stringify({ chainId: atlantic.id, factory, usdc, vaults }, null, 2) + "\n",
);
log("Wrote src/lib/deployment.json");
