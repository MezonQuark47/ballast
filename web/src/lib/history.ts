// How a vault got here: its price, size and free cash over the last days, read from old blocks.
import { type Address, type PublicClient } from "viem";
import { vaultAbi } from "./abi.ts";
import { DAY, type Vault } from "./facts.ts";
import { readExits } from "./free.ts";

export type Point = { time: number; price: number; total: number; free: number | null };

export async function readHistory(client: PublicClient, usdc: Address, v: Vault, days = 14, points = 7): Promise<Point[]> {
  const now = await client.getBlock();
  const probe = await client.getBlock({ blockNumber: now.number - 5_000n });
  const perDay = (5_000 * DAY) / Number(now.timestamp - probe.timestamp);
  const read = await Promise.all(Array.from({ length: points }, async (_, i): Promise<Point | null> => {
    const back = BigInt(Math.round((perDay * days * i) / (points - 1)));
    const blockNumber = now.number - back;
    try {
      const at = { address: v.address, abi: vaultAbi, blockNumber } as const;
      const [block, price, total, exits] = await Promise.all([
        client.getBlock({ blockNumber }),
        client.readContract({ ...at, functionName: "convertToAssets", args: [10n ** 18n] }),
        client.readContract({ ...at, functionName: "totalAssets" }),
        v.term ? null : readExits(client, usdc, v.address, blockNumber),
      ]);
      return { time: Number(block.timestamp), price: Number(price), total: Number(total) / 1e6, free: exits ? Number(exits.free) / 1e6 : null };
    } catch {
      return null; // the vault did not exist yet, or the node has dropped that block
    }
  }));
  return read.filter((p) => p !== null).reverse();
}
