// Made-up treasuries for tests and evals.
import { DAY, type Bill, type Exit, type Facts, type Vault } from "./facts.ts";

export const dollars = (n: number) => BigInt(Math.round(n * 1e6));
/** 22 December 2026, 12:00 UTC. */
export const NOW = Date.UTC(2026, 11, 22, 12) / 1000;
const address = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as const;

export const vault = (n: number, over: Partial<Vault> = {}): Vault => ({
  address: address(n), name: `Vault ${n}`, term: false, group: 0, maxBps: 4_000, ok: true,
  held: 0n, queued: 0n, price: 1_000_000n, peakPrice: 1_000_000n, totalAssets: dollars(5_000_000),
  free: over.term ? 0n : dollars(1_000_000), reach: over.term ? 0n : over.free ?? dollars(1_000_000), steps: [],
  apy: 0.05, takesDeposits: true, payout: null, ...over,
});

export const termVault = (n: number, over: Partial<Vault> = {}): Vault =>
  vault(n, { term: true, apy: 0.12, payout: { noticeBy: NOW + 21 * DAY, payday: NOW + 30 * DAY }, ...over });

export const bill = (id: number, amount: number, inDays: number, over: Partial<Bill> = {}): Bill => ({
  id, to: address(0xb111 + id), label: `Bill ${id}`, amount: dollars(amount), due: NOW + inDays * DAY, repeat: 0, day: 1, ...over,
});

export const exit = (n: number, amount: number, inDays: number, over: Partial<Exit> = {}): Exit => ({
  vault: address(n), id: BigInt(n), value: dollars(amount), state: "waiting", payday: NOW + inDays * DAY, byOwner: false, ...over,
});

export const facts = (over: Partial<Facts> = {}): Facts => ({
  address: address(0x7ea), owner: address(0x0e), agent: address(0xa9), now: NOW, block: 1_000_000, cash: 0n,
  limits: { minCashBps: 2_000, maxLossBps: 100, dailyCostBps: 10, maxTermBps: 3_000, billDays: 7 },
  groups: {}, mandate: "", mandateVersion: 0, costLeft: dollars(10), vaults: [], bills: [], exits: [], ...over,
});
