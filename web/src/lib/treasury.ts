import type { Address, PublicClient } from "viem";
import { factoryAbi, treasuryAbi, usdcAbi, vaultAbi } from "./abi.ts";
import { readApy } from "./apy.ts";
import { readExits } from "./free.ts";
import type { Action, PlanInput, VaultInput } from "./planner.ts";

export type Deployment = {
  chainId: number;
  factory: Address;
  usdc: Address;
  vaults: { address: Address; name: string; maxBps: number }[];
  /** A treasury anyone can look at without a wallet. */
  demo?: Address;
  agent?: Address;
};

export type Move = { target: Address; time: number; kind: number; byAgent: boolean; amount: bigint };
export const MOVE_KINDS = ["Deposit", "Pull", "Forced pull", "Withdrawal"] as const;

export type TreasuryState = Omit<PlanInput, "vaults"> & {
  address: Address;
  owner: Address;
  agent: Address;
  dailyCostBps: number;
  costLeft: bigint;
  /** earned is null while a vault does not report its price. */
  vaults: (VaultInput & { earned: bigint | null })[];
};

export const nameOf = (d: Deployment, vault: Address) =>
  d.vaults.find((x) => x.address.toLowerCase() === vault.toLowerCase())?.name ?? `${vault.slice(0, 6)}…${vault.slice(-4)}`;

export const DEFAULT_LIMITS = { minCashBps: 2_000, maxLossBps: 100, dailyCostBps: 10 };

/** Arguments for opening a treasury with this deployment's vaults and the given agent. */
export const openArgs = (d: Deployment, agent: Address, limits = DEFAULT_LIMITS) =>
  [agent, limits, d.vaults.map((v) => ({ vault: v.address, maxBps: v.maxBps }))] as const;

/** Every treasury that chose this agent. One that holds a vault we do not know is left out: its code could waste the agent's gas. */
export async function findTreasuries(client: PublicClient, d: Deployment, agent: Address): Promise<Address[]> {
  const known = new Set(d.vaults.map((v) => v.address.toLowerCase()));
  const total = Number(await client.readContract({ address: d.factory, abi: factoryAbi, functionName: "count" }));
  const found: Address[] = [];
  for (let from = 0; from < total; from += 200) {
    const page = await client.readContract({ address: d.factory, abi: factoryAbi, functionName: "list", args: [BigInt(from), 200n] });
    const [agents, vaults] = await Promise.all([
      client.multicall({ allowFailure: false, contracts: page.map((address) => ({ address, abi: treasuryAbi, functionName: "agent" }) as const) }),
      client.multicall({ allowFailure: false, contracts: page.map((address) => ({ address, abi: treasuryAbi, functionName: "vaults" }) as const) }),
    ]);
    page.forEach((address, i) => {
      if (agents[i] === agent && vaults[i].length > 0 && vaults[i].every((v) => known.has(v.toLowerCase()))) found.push(address);
    });
  }
  return found;
}

export async function readTreasury(client: PublicClient, d: Deployment, address: Address): Promise<TreasuryState> {
  const t = { address, abi: treasuryAbi } as const;
  const [owner, agent, [minCashBps, maxLossBps, dailyCostBps], costLeft, vaults, cash] = await client.multicall({
    allowFailure: false,
    contracts: [
      { ...t, functionName: "owner" },
      { ...t, functionName: "agent" },
      { ...t, functionName: "limits" },
      { ...t, functionName: "costLeft" },
      { ...t, functionName: "vaults" },
      { address: d.usdc, abi: usdcAbi, functionName: "balanceOf", args: [address] },
    ],
  });
  const rows = await Promise.all(vaults.map(async (v) => {
    const [[rule, held, price, totalAssets], exits] = await Promise.all([
      client.multicall({
        contracts: [
          { ...t, functionName: "rules", args: [v] },
          { ...t, functionName: "valueIn", args: [v] },
          { ...t, functionName: "sharePrice", args: [v] },
          { address: v, abi: vaultAbi, functionName: "totalAssets" },
        ],
      }),
      readExits(client, d.usdc, v),
    ]);
    // Our own contract always answers, so this failure is the network's.
    if (rule.status === "failure") throw rule.error;
    const [, maxBps, peakPrice, netIn] = rule.result;
    const ok = held.status === "success" && price.status === "success" && totalAssets.status === "success";
    return {
      address: v, name: nameOf(d, v), maxBps, peakPrice, ok,
      held: ok ? held.result : 0n,
      price: ok ? price.result : 0n,
      totalAssets: ok ? totalAssets.result : 0n,
      earned: ok ? held.result - netIn : null,
      free: exits.free, reach: exits.reach, steps: exits.steps,
    };
  }));
  return { address, owner, agent, minCashBps, maxLossBps, dailyCostBps, costLeft, cash, vaults: rows };
}

export async function readMoves(client: PublicClient, treasury: Address, count = 50): Promise<Move[]> {
  return [...await client.readContract({ address: treasury, abi: treasuryAbi, functionName: "lastMoves", args: [BigInt(count)] })];
}

export async function readYields(client: PublicClient, vaults: Address[]): Promise<Record<string, number | null>> {
  return Object.fromEntries(await Promise.all(vaults.map(async (v) => [v, await readApy(client, v)] as const)));
}

/** Turns a planned action into a contract call with a 0.1% price bound. */
export async function toCall(client: PublicClient, treasury: Address, a: Action) {
  const deposit = a.kind === "deposit";
  const shares = await client.readContract({
    address: a.vault, abi: vaultAbi,
    functionName: deposit ? "previewDeposit" : "previewWithdraw",
    args: [a.amount],
  });
  const t = { address: treasury, abi: treasuryAbi } as const;
  if (deposit) return { ...t, functionName: "deposit", args: [a.vault, a.amount, (shares * 999n) / 1000n] } as const;
  const most = (shares * 1001n) / 1000n + 1n;
  if (a.steps.length) return { ...t, functionName: "forcePull", args: [a.vault, a.steps, a.amount, most] } as const;
  return { ...t, functionName: "pull", args: [a.vault, a.amount, most] } as const;
}

/** Pharos charges the gas limit, not the gas used, so the buffer stays small. */
export const withBuffer = (gas: bigint) => (gas * 12n) / 10n;
