// Decides what the agent should do. Pure functions only: same input, same plan.
// The contract enforces the owner's limits again, so a bug here cannot break them.

export const BPS = 10_000n;

export type VaultInput = {
  address: `0x${string}`;
  name: string;
  maxBps: number;
  /** Treasury's position, in asset units. */
  held: bigint;
  /** Cash anyone could take out of the vault right now. */
  free: bigint;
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
};

export type Note = { vault: `0x${string}`; name: string; text: string };
export type Plan = { actions: Action[]; notes: Note[]; total: bigint };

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
const pos = (a: bigint) => (a > 0n ? a : 0n);

export const freeBps = (v: Pick<VaultInput, "free" | "totalAssets">) =>
  v.totalAssets === 0n ? BPS : min((v.free * BPS) / v.totalAssets, BPS);

export const lossBps = (v: Pick<VaultInput, "price" | "peakPrice">) =>
  v.peakPrice === 0n || v.price >= v.peakPrice ? 0n : ((v.peakPrice - v.price) * BPS) / v.peakPrice;

export function plan(input: PlanInput): Plan {
  const total = input.vaults.reduce((sum, v) => sum + v.held, input.cash);
  const share = (total * MIN_TIDY_BPS) / BPS;
  const tidy = share > MIN_MOVE ? share : MIN_MOVE;
  const headroom = (total * HEADROOM_BPS) / BPS + 1n;
  const actions: Action[] = [];
  const notes: Note[] = [];
  let cash = input.cash;
  const open: { v: VaultInput; room: bigint }[] = [];

  for (const v of input.vaults) {
    const cap = (total * BigInt(v.maxBps)) / BPS;
    const exitCap = (v.free * EXIT_SHARE_BPS) / BPS;
    const lost = lossBps(v) > BigInt(input.maxLossBps);
    const target = lost ? 0n : min(cap, exitCap);

    if (v.held > target) {
      const want = v.held - target;
      const amount = min(want, v.free);
      const reason = lost
        ? "Share price fell past your loss limit"
        : exitCap < cap
          ? "Too little cash left in the vault to exit quickly"
          : "Position is over your cap";
      const least = lost ? MIN_MOVE : tidy;
      if (amount >= least) {
        actions.push({ kind: "pull", vault: v.address, name: v.name, amount, reason });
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
    if (target > v.held) open.push({ v, room: target - v.held });
  }

  // Refill the cash reserve before anything goes out.
  const reserve = (total * BigInt(input.minCashBps) + BPS - 1n) / BPS;
  for (const v of [...input.vaults].sort((a, b) => (a.free < b.free ? 1 : -1))) {
    const short = pos(reserve - cash);
    if (short < tidy) break;
    const earlier = actions.find((a) => a.vault === v.address);
    const taken = earlier?.amount ?? 0n;
    const amount = min(short, min(v.held - taken, v.free - taken));
    if (amount < MIN_MOVE) continue;
    if (earlier) {
      earlier.amount += amount;
      earlier.reason += ", and cash is below your reserve";
    }
    else actions.push({ kind: "pull", vault: v.address, name: v.name, amount, reason: "Cash is below your reserve" });
    cash += amount;
  }

  // Spread spare cash, most liquid vault first.
  let spare = pos(cash - reserve);
  open.sort((a, b) => (freeBps(a.v) < freeBps(b.v) ? 1 : -1));
  for (const { v, room } of open) {
    const amount = pos(min(room, spare) - headroom);
    if (amount < tidy) continue;
    actions.push({ kind: "deposit", vault: v.address, name: v.name, amount, reason: "Spare cash, vault is healthy and under its cap" });
    spare -= amount;
  }

  return { actions, notes, total };
}
