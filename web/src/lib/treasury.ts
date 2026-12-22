// Reads treasuries from the chain and turns actions into contract calls.
import {
  encodeFunctionData, hexToString, isAddressEqual, maxUint256, stringToHex, type Address, type ContractFunctionArgs, type Hex, type PublicClient,
} from "viem";
import { factoryAbi, treasuryAbi, usdcAbi, vaultAbi } from "./abi.ts";
import { readApy } from "./apy.ts";
import type { Action, Bill, Exit, Facts, Limits, Vault } from "./facts.ts";
import { readExits, stepsFor } from "./free.ts";
import { readSchedule } from "./schedule.ts";

export type Deployment = {
  chainId: number;
  factory: Address;
  usdc: Address;
  vaults: { address: Address; name: string; maxBps: number; group: number }[];
  /** Vaults of one group hold the same kind of loans and share a cap. Group 1 comes first. */
  groups: { name: string; maxBps: number }[];
  /** A treasury anyone can look at without a wallet. */
  demo?: Address;
  agent?: Address;
};

export const MOVE_KINDS = ["Deposit", "Pull", "Forced pull", "Withdrawal", "Bill", "Exit asked", "Exit paid", "Exit cancelled"] as const;
export type Move = { target: Address; time: number; kind: number; byAgent: boolean; amount: bigint };
export type Decision = {
  id: number;
  time: number;
  seenBlock: number;
  madeBlock: number;
  mandate: number;
  byAgent: boolean;
  situation: Hex;
  moves: Move[];
  reason: string | null;
  hash: Hex | null;
};

/** Earnings since the first deposit. Null while a vault does not report its price. */
export type TreasuryState = Facts & { earned: Record<Address, bigint | null> };

export const DEFAULT_LIMITS: Limits = { minCashBps: 2_000, maxLossBps: 100, dailyCostBps: 10, maxTermBps: 2_500, billDays: 7 };

export type NewBill = { to: Address; amount: bigint; due: number; repeat: 0 | 1 | 2; label: string };
export type Terms = { limits: Limits; caps: Record<Address, number>; groupCaps: number[]; bills: NewBill[]; mandate: string };

export const defaultTerms = (d: Deployment): Terms => ({
  limits: DEFAULT_LIMITS,
  caps: Object.fromEntries(d.vaults.map((v) => [v.address, v.maxBps])),
  groupCaps: d.groups.map((g) => g.maxBps),
  bills: [],
  mandate: "",
});

/** A label has to fit in 32 bytes. Longer ones are cut at a whole character. */
export function toLabel(text: string): Hex {
  let cut = text.trim();
  while (new TextEncoder().encode(cut).length > 32) cut = [...cut].slice(0, -1).join("");
  return stringToHex(cut, { size: 32 });
}

export const toBill = (b: NewBill) => ({ to: b.to, amount: b.amount, due: b.due, repeat: b.repeat, label: toLabel(b.label) });

/** Arguments for opening a treasury with this deployment's vaults and the given agent. */
export function openArgs(d: Deployment, agent: Address, terms: Terms = defaultTerms(d)) {
  // Addresses come with and without capital letters. A cap that is not found is an error, never the usual cap.
  const caps = new Map(Object.entries(terms.caps).map(([vault, bps]) => [vault.toLowerCase(), bps]));
  const capOf = (vault: Address) => {
    const bps = caps.get(vault.toLowerCase());
    if (bps === undefined) throw new Error(`No cap was given for ${nameOf(d, vault)}`);
    return bps;
  };
  return [{
    agent,
    limits: terms.limits,
    vaults: d.vaults.map((v) => ({ vault: v.address, maxBps: capOf(v.address), group: v.group })),
    groupCaps: terms.groupCaps,
    bills: terms.bills.map(toBill),
    mandate: terms.mandate.trim(),
  }] as const;
}

export const nameOf = (d: Deployment, vault: Address) =>
  d.vaults.find((x) => x.address.toLowerCase() === vault.toLowerCase())?.name ?? `${vault.slice(0, 6)}…${vault.slice(-4)}`;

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
      if (isAddressEqual(agents[i], agent) && vaults[i].length > 0 && vaults[i].every((v) => known.has(v.toLowerCase()))) found.push(address);
    });
  }
  return found;
}

/** True when this agent works for the treasury and knows all of its vaults. */
export async function servedBy(client: PublicClient, d: Deployment, agent: Address, treasury: Address): Promise<boolean> {
  const t = { address: treasury, abi: treasuryAbi } as const;
  const [chosen, vaults] = await client.multicall({
    allowFailure: false, contracts: [{ ...t, functionName: "agent" }, { ...t, functionName: "vaults" }],
  });
  return isAddressEqual(chosen, agent) && vaults.every((v) => d.vaults.some((x) => x.address.toLowerCase() === v.toLowerCase()));
}

/** Everything about a treasury, read at one block. */
export async function readTreasury(client: PublicClient, d: Deployment, address: Address): Promise<TreasuryState> {
  const block = await client.getBlock();
  const at = { blockNumber: block.number } as const;
  const now = Number(block.timestamp);
  const t = { address, abi: treasuryAbi } as const;
  const [owner, agent, limits, costLeft, mandate, version, list, bills, exits, cash] = await client.multicall({
    ...at, allowFailure: false,
    contracts: [
      { ...t, functionName: "owner" },
      { ...t, functionName: "agent" },
      { ...t, functionName: "limits" },
      { ...t, functionName: "costLeft" },
      { ...t, functionName: "mandate" },
      { ...t, functionName: "mandateVersion" },
      { ...t, functionName: "vaults" },
      { ...t, functionName: "bills" },
      { ...t, functionName: "exits" },
      { address: d.usdc, abi: usdcAbi, functionName: "balanceOf", args: [address] },
    ],
  });
  const [minCashBps, maxLossBps, dailyCostBps, maxTermBps, billDays] = limits;

  const read = await Promise.all(list.map(async (v): Promise<{ vault: Vault; exits: Exit[]; earned: bigint | null }> => {
    const [[rule, held, price, totalAssets, most], apy] = await Promise.all([
      client.multicall({
        ...at,
        contracts: [
          { ...t, functionName: "rules", args: [v] },
          { ...t, functionName: "valueIn", args: [v] },
          { ...t, functionName: "sharePrice", args: [v] },
          { address: v, abi: vaultAbi, functionName: "totalAssets" },
          { address: v, abi: vaultAbi, functionName: "maxDeposit", args: [address] },
        ],
      }),
      readApy(client, v),
    ]);
    // Our own contract always answers, so this failure is the network's.
    if (rule.status === "failure") throw rule.error;
    const [, term, group, maxBps, peakPrice, , netIn] = rule.result;
    const ok = held.status === "success" && price.status === "success" && totalAssets.status === "success";
    const [cashOut, schedule] = await Promise.all([
      term ? null : readExits(client, d.usdc, v, block.number),
      term ? readSchedule(client, v, now, block.number) : null,
    ]);

    const mine = exits.filter((e) => e.vault === v);
    const states = await client.multicall({
      ...at,
      contracts: mine.flatMap((e) => [
        { address: v, abi: vaultAbi, functionName: "pendingRedeemRequest", args: [e.id, address] } as const,
        { address: v, abi: vaultAbi, functionName: "claimableRedeemRequest", args: [e.id, address] } as const,
        { address: v, abi: vaultAbi, functionName: "convertToAssets", args: [e.shares] } as const,
      ]),
    });
    const open = await Promise.all(mine.map(async (e, i): Promise<Exit | null> => {
      const [waiting, ready, value] = states.slice(i * 3, i * 3 + 3);
      if (waiting.status === "failure" || ready.status === "failure" || value.status === "failure") return null;
      const state = ready.result > 0n ? "ready" : waiting.result > 0n ? "waiting" : "closed";
      return { vault: v, id: e.id, value: value.result, state, byOwner: e.byOwner, payday: await schedule!.paydayOf(e.id).catch(() => null) };
    }));
    const known = open.filter((e) => e !== null);
    const queued = known.filter((e) => e.state !== "closed").reduce((s, e) => s + e.value, 0n);
    const value = ok ? held.result : 0n;
    return {
      exits: known,
      earned: ok ? value - netIn : null,
      vault: {
        address: v, name: nameOf(d, v), term, group, maxBps, peakPrice, ok, apy,
        held: value,
        // The parts are rounded one by one, so they can add up to a unit more than the whole.
        queued: queued < value ? queued : value,
        price: ok ? price.result : 0n,
        totalAssets: ok ? totalAssets.result : 0n,
        free: cashOut?.free ?? 0n, reach: cashOut?.reach ?? 0n, steps: cashOut?.steps ?? [],
        // Morpho vaults answer 0 to maxDeposit even when they are open. The trial run before sending shows the truth.
        takesDeposits: most.status === "failure" || most.result > 0n || Boolean(cashOut?.markets.length),
        payout: schedule?.payout ?? null,
      },
    };
  }));

  const groupIds = [...new Set(read.map((r) => r.vault.group).filter((g) => g > 0))];
  const caps = await client.multicall({
    ...at, allowFailure: false,
    contracts: groupIds.map((g) => ({ ...t, functionName: "groupCaps", args: [g] }) as const),
  });

  return {
    address, owner, agent, now, block: Number(block.number), cash, costLeft, mandate, mandateVersion: Number(version),
    limits: { minCashBps, maxLossBps, dailyCostBps, maxTermBps, billDays },
    groups: Object.fromEntries(groupIds.map((g, i) => [g, { name: d.groups[g - 1]?.name ?? `Group ${g}`, maxBps: caps[i] }])),
    vaults: read.map((r) => r.vault),
    exits: read.flatMap((r) => r.exits),
    bills: bills.map((b): Bill => ({
      id: b.id, to: b.to, amount: b.amount, due: b.due, repeat: b.repeat as Bill["repeat"], day: b.day,
      label: hexToString(b.label, { size: 32 }).replace(/\p{Cc}/gu, "") || `Bill ${b.id}`,
    })),
    earned: Object.fromEntries(read.map((r) => [r.vault.address, r.earned])),
  };
}

export async function readMoves(client: PublicClient, treasury: Address, count = 50): Promise<Move[]> {
  return [...await client.readContract({ address: treasury, abi: treasuryAbi, functionName: "lastMoves", args: [BigInt(count)] })];
}

/** The latest decisions with their moves. Each reason lives in its block's log, so they are looked up one block at a time. */
export async function readDecisions(client: PublicClient, treasury: Address, count = 10): Promise<Decision[]> {
  const t = { address: treasury, abi: treasuryAbi } as const;
  const [total, list, moveCount, moves] = await client.multicall({
    allowFailure: false,
    contracts: [
      { ...t, functionName: "decisionCount" },
      { ...t, functionName: "lastDecisions", args: [BigInt(count)] },
      { ...t, functionName: "moveCount" },
      { ...t, functionName: "lastMoves", args: [200n] },
    ],
  });
  return Promise.all(list.map(async (x, i) => {
    const id = Number(total) - 1 - i;
    const block = BigInt(x.madeBlock);
    const [log] = await client.getContractEvents({ ...t, eventName: "Decided", args: { id: BigInt(id) }, fromBlock: block, toBlock: block }).catch(() => []);
    return {
      id, time: x.time, seenBlock: x.seenBlock, madeBlock: x.madeBlock, mandate: x.mandate, byAgent: x.byAgent, situation: x.situation,
      moves: Array.from({ length: x.moves }, (_, k) => moves[Number(moveCount) - 1 - x.firstMove - k]).filter((m) => m !== undefined),
      reason: log?.args.reason ?? null, hash: log?.transactionHash ?? null,
    };
  }));
}

/** The last decision alone, which is all the agent needs to know whether anything is new. */
export async function lastDecision(client: PublicClient, treasury: Address) {
  const [d] = await client.readContract({ address: treasury, abi: treasuryAbi, functionName: "lastDecisions", args: [1n] });
  return d ?? null;
}

export async function readYields(client: PublicClient, vaults: Address[]): Promise<Record<Address, number | null>> {
  return Object.fromEntries(await Promise.all(vaults.map(async (v) => [v, await readApy(client, v)] as const)));
}

/** Turns actions into encoded contract calls, each with a 0.1% price bound. Money comes in before it goes out. */
export async function toCalls(client: PublicClient, f: Facts, actions: Action[]): Promise<Hex[]> {
  const order = { collect: 0, cancel: 1, pull: 2, pay: 3, ask: 4, deposit: 5 };
  const merged: Action[] = [];
  for (const a of [...actions].sort((x, y) => order[x.kind] - order[y.kind])) {
    // Two reasons to pull from one vault are still one withdrawal.
    const same = a.kind === "pull" && merged.find((m) => m.kind === "pull" && m.vault === a.vault);
    if (same && "amount" in same && a.kind === "pull") same.amount += a.amount;
    else merged.push({ ...a });
  }
  return Promise.all(merged.map(async (a) => {
    const encode = <N extends "pull" | "payBill" | "deposit" | "askExit" | "collectExit" | "cancelExit">(
      functionName: N, args: ContractFunctionArgs<typeof treasuryAbi, "nonpayable", N>,
    ) => encodeFunctionData({ abi: treasuryAbi, functionName, args } as Parameters<typeof encodeFunctionData>[0]);
    if (a.kind === "pay") return encode("payBill", [a.bill]);
    if (a.kind === "collect") return encode("collectExit", [a.vault, a.id]);
    if (a.kind === "cancel") return encode("cancelExit", [a.vault, a.id]);

    const v = f.vaults.find((x) => x.address === a.vault)!;
    const quote = (functionName: "previewDeposit" | "previewWithdraw" | "convertToShares") =>
      client.readContract({ address: a.vault, abi: vaultAbi, functionName, args: [a.amount] });
    if (a.kind === "deposit") return encode("deposit", [a.vault, a.amount, ((await quote("previewDeposit")) * 999n) / 1000n]);
    // Everything that is left goes out as shares, so no dust stays behind.
    const all = a.amount >= v.held - v.queued - 1n;
    if (a.kind === "ask") {
      const share = (await client.readContract({ address: f.address, abi: treasuryAbi, functionName: "rules", args: [a.vault] }))[5];
      const have = await client.readContract({ address: share, abi: vaultAbi, functionName: "balanceOf", args: [f.address] });
      const shares = all ? have : await quote("convertToShares");
      return encode("askExit", [a.vault, shares < have ? shares : have]);
    }
    const steps = stepsFor(v, a.amount);
    if (all) return encode("pull", [a.vault, maxUint256, (a.amount * 999n) / 1000n, steps]);
    return encode("pull", [a.vault, a.amount, ((await quote("previewWithdraw")) * 1001n) / 1000n + 1n, steps]);
  }));
}

/** One decision as a single transaction: the reason and everything it leads to. */
export const actCall = (f: Pick<Facts, "address" | "block">, situation: Hex, reason: string, calls: Hex[]) =>
  ({ address: f.address, abi: treasuryAbi, functionName: "act", args: [f.block, situation, reason, calls] }) as const;

/** Pharos charges the gas limit, not the gas used, so the buffer stays small. */
export const withBuffer = (gas: bigint) => (gas * 12n) / 10n;
