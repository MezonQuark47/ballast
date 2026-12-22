// Decides what the agent should do. Pure functions only: same input, same plan.
// The contract enforces the owner's limits again, so a bug here cannot break them.
import { stepsFor, type ForceStep } from "./free.ts";

export const BPS = 10_000n;

export type VaultInput = {
  address: `0x${string}`;
  name: string;
  maxBps: number;
  /** False when the vault does not report a price. It then counts as zero. */
  ok: boolean;
  /** Treasury's position, in asset units. */
  held: bigint;
  /** Cash a normal withdrawal could take out of the vault right now. */
  free: bigint;
  /** The same with a forced exit on top. */
  reach: bigint;
  steps: ForceStep[];
  totalAssets: bigint;
  price: bigint;
  peakPrice: bigint;
};

export type PlanInput = {
  cash: bigint;
  minCashBps: number;
  maxLossBps: number;
  vaults: VaultInput[];
};

export type Action = {
  kind: "deposit" | "pull";
  vault: `0x${string}`;
  name: string;
  amount: bigint;
  reason: string;
  /** Not empty when the cash has to be forced out of other markets. */
  steps: ForceStep[];
};

export type Note = { vault: `0x${string}`; name: string; text: string };
export type Plan = {
  actions: Action[];
  notes: Note[];
  total: bigint;
  /** A share price has risen enough that the contract should record the new high. */
  checkpoint: boolean;
};

/** Our position may use at most this share of a vault's free cash. */
export const EXIT_SHARE_BPS = 2_500n;
/** Below this share of free cash a vault takes no new money. */
export const MIN_FREE_BPS = 500n;
/** Ignore moves smaller than this, they cost more attention than they earn. */
export const MIN_MOVE = 1_000_000n;
/** Moves that only tidy up must also reach 0.1% of the treasury, or interest would trigger them all day. */
export const MIN_TIDY_BPS = 10n;
/** Room left under each limit (0.01% of the treasury) for interest earned before the move lands. */
export const HEADROOM_BPS = 1n;

const min = (a: bigint, b: bigint) => (a < b ? a : b);
const max = (a: bigint, b: bigint) => (a > b ? a : b);
const pos = (a: bigint) => max(a, 0n);

export const freeBps = (v: Pick<VaultInput, "free" | "totalAssets">) =>
  v.totalAssets === 0n ? BPS : min((v.free * BPS) / v.totalAssets, BPS);

export const lossBps = (v: Pick<VaultInput, "price" | "peakPrice">) =>
  v.peakPrice === 0n || v.price >= v.peakPrice ? 0n : ((v.peakPrice - v.price) * BPS) / v.peakPrice;

export function plan(input: PlanInput): Plan {
  const total = input.vaults.reduce((sum, v) => sum + v.held, input.cash);
  const share = (total * MIN_TIDY_BPS) / BPS;
  const tidy = max(share, MIN_MOVE);
  const headroom = (total * HEADROOM_BPS) / BPS + 1n;
  const actions: Action[] = [];
  const notes: Note[] = [];
  let cash = input.cash;
  const open: { v: VaultInput; room: bigint }[] = [];
  const healthy = input.vaults.filter((v) => v.ok);

  for (const v of input.vaults) {
    if (!v.ok) {
      notes.push({ vault: v.address, name: v.name, text: "Not reporting a price. Counted as zero and left alone." });
      continue;
    }
    const cap = (total * BigInt(v.maxBps)) / BPS;
    const exitCap = (v.free * EXIT_SHARE_BPS) / BPS;
    const lost = lossBps(v) > BigInt(input.maxLossBps);

    // Pulling also shrinks the free cash, so solve for the point where the position fits what is left.
    const overExit = v.held > exitCap ? ((v.held - exitCap) * BPS + (BPS - EXIT_SHARE_BPS) - 1n) / (BPS - EXIT_SHARE_BPS) : 0n;
    const overCap = pos(v.held - cap);
    const want = lost ? v.held : min(max(overExit, overCap), v.held);

    if (want > 0n) {
      const amount = min(want, v.reach);
      const reason = lost
        ? "Share price fell past your loss limit"
        : overExit > overCap
          ? "Too little cash left in the vault to exit quickly"
          : "Position is over your cap";
      const least = lost ? MIN_MOVE : tidy;
      if (amount >= least) {
        actions.push({ kind: "pull", vault: v.address, name: v.name, amount, reason, steps: [] });
        cash += amount;
      }
      if (amount < want && want >= least) {
        notes.push({ vault: v.address, name: v.name, text: "Not enough free cash to pull everything. Will retry." });
      }
      continue;
    }
    if (lost) {
      notes.push({ vault: v.address, name: v.name, text: "Past your loss limit. No deposits." });
      continue;
    }
    if (freeBps(v) < MIN_FREE_BPS) {
      notes.push({ vault: v.address, name: v.name, text: "Under 5% of the vault is free. No new deposits." });
      continue;
    }
    const target = min(cap, exitCap);
    if (target > v.held) open.push({ v, room: target - v.held });
  }

  // Refill the cash reserve before anything goes out.
  const reserve = (total * BigInt(input.minCashBps) + BPS - 1n) / BPS;
  for (const v of [...healthy].sort((a, b) => (a.reach < b.reach ? 1 : -1))) {
    const short = pos(reserve - cash);
    if (short < tidy) break;
    const earlier = actions.find((a) => a.vault === v.address);
    const taken = earlier?.amount ?? 0n;
    const amount = min(short, min(v.held - taken, v.reach - taken));
    if (amount < MIN_MOVE) continue;
    if (earlier) {
      earlier.amount += amount;
      earlier.reason += ", and cash is below your reserve";
    }
    else actions.push({ kind: "pull", vault: v.address, name: v.name, amount, reason: "Cash is below your reserve", steps: [] });
    cash += amount;
  }
  for (const a of actions) a.steps = stepsFor(input.vaults.find((v) => v.address === a.vault)!, a.amount);

  // Spread spare cash, most liquid vault first.
  let spare = pos(cash - reserve);
  open.sort((a, b) => (freeBps(a.v) < freeBps(b.v) ? 1 : -1));
  for (const { v, room } of open) {
    const amount = pos(min(room, spare) - headroom);
    if (amount < tidy) continue;
    actions.push({ kind: "deposit", vault: v.address, name: v.name, amount, reason: "Spare cash, vault is healthy and under its cap", steps: [] });
    spare -= amount;
  }

  const step = max(BigInt(input.maxLossBps) / 4n, 1n);
  const checkpoint = healthy.some((v) => v.held > 0n && v.price * BPS > v.peakPrice * (BPS + step));
  return { actions, notes, total, checkpoint };
}

/** Pulls needed before the owner can take this much out as cash, or null when it cannot all leave now. */
export function planWithdrawal(input: Pick<PlanInput, "cash" | "vaults">, amount: bigint): Action[] | null {
  let short = pos(amount - input.cash);
  const actions: Action[] = [];
  const can = (v: VaultInput) => (v.ok ? min(v.held, v.reach) : 0n);
  for (const v of [...input.vaults].sort((a, b) => (can(a) < can(b) ? 1 : -1))) {
    const take = min(short, can(v));
    if (take === 0n) continue;
    actions.push({ kind: "pull", vault: v.address, name: v.name, amount: take, reason: "Needed for your withdrawal", steps: stepsFor(v, take) });
    short -= take;
  }
  return short === 0n ? actions : null;
}
