// Local only: opens a treasury for Anvil account 0 with account 1 as agent, or stresses the vaults.
// Usage: node scripts/local-scenario.ts open | loss | dry-up
import { readFileSync } from "node:fs";
import { createTestClient, createWalletClient, http, parseAbi, publicActions, type Address } from "viem";
import { factoryAbi, treasuryAbi, usdcAbi } from "../src/lib/abi.ts";
import { atlantic } from "../src/lib/chains.ts";
import type { Deployment } from "../src/lib/treasury.ts";

const transport = http("http://127.0.0.1:8545");
const chain = createTestClient({ mode: "anvil", chain: atlantic, transport, pollingInterval: 200 }).extend(publicActions);
const wallet = createWalletClient({ chain: atlantic, transport });
const [owner, agent] = await wallet.getAddresses();
const d = JSON.parse(readFileSync(new URL("../src/lib/deployment.json", import.meta.url), "utf8")) as Deployment;
const demoVault = parseAbi(["function lend(uint256)", "function writeOff(uint256)", "function freeLiquidity() view returns (uint256)"]);
const done = async (hash: `0x${string}`) => {
  if ((await chain.waitForTransactionReceipt({ hash })).status !== "success") throw new Error(hash);
};

if (process.argv[2] === "open") {
  await done(await wallet.writeContract({ account: owner, address: d.factory, abi: factoryAbi, functionName: "create", args: [agent, { minCashBps: 2_000, maxLossBps: 100, dailyCostBps: 10 }] }));
  const t = (await chain.readContract({ address: d.factory, abi: factoryAbi, functionName: "createdBy", args: [owner] })).at(-1) as Address;
  for (const v of d.vaults) {
    await done(await wallet.writeContract({ account: owner, address: t, abi: treasuryAbi, functionName: "setVault", args: [v.address, v.maxBps] }));
  }
  await done(await wallet.writeContract({ account: owner, address: d.usdc, abi: usdcAbi, functionName: "mint", args: [t, 20_000_000_000n] }));
  console.log(t);
} else {
  const v = d.vaults[process.argv[2] === "loss" ? 0 : 1].address;
  if (process.argv[2] === "loss") {
    await done(await wallet.writeContract({ account: owner, address: v, abi: demoVault, functionName: "writeOff", args: [5_000_000_000n] }));
  } else {
    const free = await chain.readContract({ address: v, abi: demoVault, functionName: "freeLiquidity" });
    await done(await wallet.writeContract({ account: owner, address: v, abi: demoVault, functionName: "lend", args: [free - 3_000_000_000n] }));
  }
  console.log("done");
}
