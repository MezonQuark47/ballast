import type { Address, PublicClient } from "viem";
import { treasuryAbi, usdcAbi, vaultAbi } from "./abi.ts";
import { readFree } from "./free.ts";
import type { Action, PlanInput } from "./planner.ts";

export type Deployment = {
  chainId: number;
  factory: Address;
  usdc: Address;
  vaults: { address: Address; name: string; maxBps: number }[];
};

export type TreasuryState = PlanInput & { address: Address; owner: Address; agent: Address };

export async function readTreasury(client: PublicClient, d: Deployment, address: Address): Promise<TreasuryState> {
  const t = { address, abi: treasuryAbi } as const;
  const [owner, agent, minCashBps, maxLossBps, vaults, cash] = await client.multicall({
    allowFailure: false,
    contracts: [
      { ...t, functionName: "owner" },
      { ...t, functionName: "agent" },
      { ...t, functionName: "minCashBps" },
      { ...t, functionName: "maxLossBps" },
      { ...t, functionName: "vaults" },
      { address: d.usdc, abi: usdcAbi, functionName: "balanceOf", args: [address] },
    ],
  });
  const rows = await Promise.all(vaults.map((v) => Promise.all([
    client.multicall({
      allowFailure: false,
      contracts: [
        { ...t, functionName: "rules", args: [v] },
        { ...t, functionName: "valueIn", args: [v] },
        { ...t, functionName: "sharePrice", args: [v] },
        { address: v, abi: vaultAbi, functionName: "totalAssets" },
      ],
    }),
    readFree(client, d.usdc, v),
  ])));
  return {
    address, owner, agent, minCashBps, maxLossBps, cash,
    vaults: rows.map(([[rule, held, price, totalAssets], { free }], i) => ({
      address: vaults[i],
      name: d.vaults.find((x) => x.address.toLowerCase() === vaults[i].toLowerCase())?.name ?? vaults[i],
      maxBps: rule[1], peakPrice: rule[2], held, price, totalAssets, free,
    })),
  };
}

/** Turns a planned action into a contract call with a 0.1% price bound. */
export async function toCall(client: PublicClient, treasury: Address, a: Action) {
  const deposit = a.kind === "deposit";
  const shares = await client.readContract({
    address: a.vault, abi: vaultAbi,
    functionName: deposit ? "previewDeposit" : "previewWithdraw",
    args: [a.amount],
  });
  const bound = deposit ? (shares * 999n) / 1000n : (shares * 1001n) / 1000n + 1n;
  return {
    address: treasury, abi: treasuryAbi,
    functionName: deposit ? "deposit" : "pull",
    args: [a.vault, a.amount, bound],
  } as const;
}

/** Pharos charges the gas limit, not the gas used, so the buffer stays small. */
export const withBuffer = (gas: bigint) => (gas * 12n) / 10n;
