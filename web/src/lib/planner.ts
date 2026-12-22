// What has to happen whatever anyone thinks, and what plain rules would do with the rest. Pure code, no model.
import {
  EXIT_SHARE_BPS, MIN_MOVE, apply, cashFloor, firstGap, freeBps, isLost, ladder, min, max, onDemand, pos, room, totalOf,
  type Action, type Facts, type Vault,
} from "./facts.ts";

const BPS = 10_000n;
/** Moves smaller than this share of the treasury are not worth the gas. */
const MIN_TIDY_BPS = 10n;

export type Step = Action & { why: string };
export type Note = { name: string; text: string };
export type Plan = {
  /** Protective moves: collect, cut risk, refill cash, pay bills, ask for exits in time. */
  must: Step[];
  /** Where plain rules would put the spare cash. Used when no model is there to think. */
  may: Step[];
  notes: Note[];
  /** The treasury after the protective moves. This is what the model gets to decide about. */
  after: Facts;
  /** True when a vault's price has risen enough to record a new high. */
  checkpoint: boolean;
};

export const tidyOf = (f: Facts) => max((totalOf(f) * MIN_TIDY_BPS) / BPS, MIN_MOVE);

export function plan(f: Facts): Plan {
  let g = f;
  const must: Step[] = [];
  const notes: Note[] = [];
  const tidy = tidyOf(f);
  const total = totalOf(f);
  const take = (s: Step) => {
    const r = apply(g, [s]);
    if (r.problems.length) return false;
    g = r.facts;
    must.push(s);
    return true;
  };

  for (const e of f.exits) {
    if (e.state !== "waiting") take({ kind: "collect", vault: e.vault, id: e.id, why: "Payday. The cash is ready to collect" });
  }

  for (const { address } of f.vaults) {
    const v = g.vaults.find((x) => x.address === address)!;
    if (!v.ok) {
      notes.push({ name: v.name, text: "Not reporting a price. Counted as zero and left alone." });
      continue;
    }
    const lost = isLost(f, v);
    const overCap = pos(v.held - (total * BigInt(v.maxBps)) / BPS);
    if (v.term) {
      const want = lost ? v.held - v.queued : min(pos(overCap - v.queued), v.held - v.queued);
      if (want >= (lost ? MIN_MOVE : tidy)) {
        take({ kind: "ask", vault: v.address, amount: want, why: lost ? "Share price fell past your loss limit" : "Position is over your cap" });
      }
      continue;
    }
    // Pulling also shrinks the free cash, so solve for the point where the position fits what is left.
    const exitCap = (v.free * EXIT_SHARE_BPS) / BPS;
    const overExit = v.held > exitCap ? ((v.held - exitCap) * BPS + (BPS - EXIT_SHARE_BPS) - 1n) / (BPS - EXIT_SHARE_BPS) : 0n;
    const want = lost ? v.held : min(max(overExit, overCap), v.held);
    const least = lost ? MIN_MOVE : tidy;
    if (want < least) continue;
    const amount = min(want, onDemand(v));
    if (amount >= least) {
      take({
        kind: "pull", vault: v.address, amount,
        why: lost ? "Share price fell past your loss limit"
          : overExit > overCap ? "Too little cash left in the vault to exit quickly" : "Position is over your cap",
      });
    }
    if (amount < want) notes.push({ name: v.name, text: "Not enough free cash to pull everything. Will retry." });
  }

  // Refill cash before anything goes out: the reserve, and the bills of the coming days.
  const floor = cashFloor(g);
  for (const v of byReach(g)) {
    const short = pos(floor.total - g.cash);
    if (short < tidy) break;
    const amount = min(short, onDemand(v));
    if (amount < MIN_MOVE) continue;
    take({ kind: "pull", vault: v.address, amount, why: floor.bills > 0n ? "Cash is needed for the reserve and coming bills" : "Cash is below your reserve" });
  }

  // Pay what is due, oldest first. A bill that has fallen behind is paid once for each period.
  for (let guard = 0; guard < 24; guard++) {
    const due = g.bills.filter((b) => b.due <= f.now).sort((a, b) => a.due - b.due)[0];
    if (!due) break;
    for (const v of byReach(g)) {
      const lack = due.amount - g.cash;
      if (lack <= 0n) break;
      const amount = min(max(lack, MIN_MOVE), onDemand(v));
      if (amount >= MIN_MOVE) take({ kind: "pull", vault: v.address, amount, why: `Needed for ${due.label}` });
    }
    if (!take({ kind: "pay", bill: due.id, why: `${due.label} is due` })) {
      notes.push({ name: due.label, text: "Due, but there is not enough cash within reach." });
      break;
    }
  }

  // A later bill that only term money can cover: ask now, because a missed deadline costs a whole period.
  for (const v of g.vaults.filter((x) => x.term && x.ok && x.payout)) {
    const gap = firstGap(g);
    if (!gap || v.payout!.payday > gap.time) continue;
    const short = ladder(g).rungs.reduce((low, r) => min(low, r.after), 0n) * -1n;
    const live = g.vaults.find((x) => x.address === v.address)!;
    const amount = min(max(short, MIN_MOVE), live.held - live.queued);
    if (amount >= MIN_MOVE) take({ kind: "ask", vault: v.address, amount, why: `${gap.label} would come up short without it` });
  }
  const gap = firstGap(g);
  if (gap) notes.push({ name: gap.label, text: "Will come up short on the current course." });

  const may = spread(g, tidy, notes);
  const raise = max(BigInt(f.limits.maxLossBps) / 4n, 1n);
  const checkpoint = f.vaults.some((v) => v.ok && v.held > 0n && v.price * BPS > v.peakPrice * (BPS + raise));
  return { must, may, notes, after: g, checkpoint };
}

/** Spare cash goes to the vault that is easiest to leave first. Rules alone never lock money up in a term vault. */
function spread(f: Facts, tidy: bigint, notes: Note[]): Step[] {
  let g = f;
  const steps: Step[] = [];
  const open = f.vaults.filter((v) => !v.term && v.ok).sort((a, b) => (freeBps(a) < freeBps(b) ? 1 : -1));
  for (const { address, name } of open) {
    const v = g.vaults.find((x) => x.address === address)!;
    const { most, because, shut } = room(g, v);
    if (shut) notes.push({ name, text: `No new deposits: ${because}.` });
    if (most < tidy) continue;
    const s: Step = { kind: "deposit", vault: address, amount: most, why: "Spare cash, vault is healthy and under its cap" };
    g = apply(g, [s]).facts;
    steps.push(s);
  }
  return steps;
}

const byReach = (f: Facts): Vault[] => [...f.vaults].sort((a, b) => (onDemand(a) < onDemand(b) ? 1 : -1));

/** Pulls needed before the owner can take this much out as cash, or null when it cannot all leave now. */
export function planWithdrawal(f: Facts, amount: bigint): Step[] | null {
  let short = pos(amount - f.cash);
  const steps: Step[] = [];
  for (const v of byReach(f)) {
    const part = min(short, onDemand(v));
    if (part === 0n) continue;
    steps.push({ kind: "pull", vault: v.address, amount: part, why: "Needed for your withdrawal" });
    short -= part;
  }
  return short === 0n ? steps : null;
}
