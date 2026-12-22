// Yearly yield. Demo vaults state their loan rate. Real vaults are measured from the share price a week ago.
import { parseAbi, type Address, type PublicClient } from "viem";
import { vaultAbi } from "./abi.ts";

const demoAbi = parseAbi([
  "function ratePerYearBps() view returns (uint256)",
  "function lent() view returns (uint256)",
  "function totalAssets() view returns (uint256)",
]);
const WEEK_OF_BLOCKS = 680_000n;
const ONE = 10n ** 24n;

export async function readApy(client: PublicClient, vault: Address): Promise<number | null> {
  const v = { address: vault, abi: demoAbi } as const;
  const [rate, lent, total] = await client.multicall({
    contracts: [{ ...v, functionName: "ratePerYearBps" }, { ...v, functionName: "lent" }, { ...v, functionName: "totalAssets" }],
  });
  if (rate.status === "success" && lent.status === "success" && total.status === "success") {
    return total.result === 0n ? 0 : (Number(rate.result) / 10_000) * (Number(lent.result) / Number(total.result));
  }
  try {
    const now = await client.getBlock();
    const then = await client.getBlock({ blockNumber: now.number - WEEK_OF_BLOCKS });
    const price = (blockNumber: bigint) =>
      client.readContract({ address: vault, abi: vaultAbi, functionName: "convertToAssets", args: [ONE], blockNumber });
    const [a, b] = await Promise.all([price(then.number), price(now.number)]);
    const years = Number(now.timestamp - then.timestamp) / 31_536_000;
    return (Number(b) / Number(a)) ** (1 / years) - 1;
  } catch {
    return null; // younger than a week, or the node keeps no history
  }
}
