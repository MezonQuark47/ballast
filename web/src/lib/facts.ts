// What a treasury looks like at one moment, and the arithmetic on it. No network here, so every rule can be tested.
import { keccak256, toHex, type Address, type Hex } from "viem";
import type { ForceStep } from "./free.ts";

export const DAY = 86_400;
const BPS = 10_000n;

export type Limits = { minCashBps: number; maxLossBps: number; dailyCostBps: number; maxTermBps: number; billDays: number };

export type Vault = {
  address: Address;
  name: string;
  /** Pays only on its own dates, and only to those who asked in time. */
  term: boolean;
  group: number;
  maxBps: number;
  /** False while the vault does not report a price. Its amounts are then zero. */
  ok: boolean;
  /** What the treasury has there, money already queued to leave included. */
  held: bigint;
  queued: bigint;
  price: bigint;
  peakPrice: bigint;
  totalAssets: bigint;
  /** Cash a normal withdrawal can take today. Zero for a term vault. */
  free: bigint;
  /** The same with a forced exit on top. */
  reach: bigint;
  steps: ForceStep[];
  apy: number | null;
  takesDeposits: boolean;
  /** For a term vault: ask by `noticeBy` to be paid on `payday`. */
  payout: { noticeBy: number; payday: number } | null;
};

export const REPEATS = ["once", "weekly", "monthly"] as const;
export type Bill = { id: number; to: Address; label: string; amount: bigint; due: number; repeat: 0 | 1 | 2; day: number };

export type Exit = {
  vault: Address;
  id: bigint;
  value: bigint;
  /** "closed" means the vault has already paid and only the record is left to clear. */
  state: "waiting" | "ready" | "closed";
  payday: number | null;
  byOwner: boolean;
};

export type Facts = {
  address: Address;
  owner: Address;
  agent: Address;
  now: number;
  block: number;
  cash: bigint;
  limits: Limits;
  /** Cap of each group in basis points, and its name for people. */
  groups: Record<number, { name: string; maxBps: number }>;
  mandate: string;
  mandateVersion: number;
  costLeft: bigint;
  vaults: Vault[];
  bills: Bill[];
  exits: Exit[];
};

export type Action =
  | { kind: "deposit"; vault: Address; amount: bigint }
  | { kind: "pull"; vault: Address; amount: bigint }
  | { kind: "ask"; vault: Address; amount: bigint }
  | { kind: "collect"; vault: Address; id: bigint }
  | { kind: "cancel"; vault: Address; id: bigint }
  | { kind: "pay"; bill: number };

/** Largest share of a vault's free cash the treasury may hold, so it can always leave quickly. */
export const EXIT_SHARE_BPS = 2_500n;
/** A vault with less free cash than this takes no new money. */
export const MIN_FREE_BPS = 500n;
export const MIN_MOVE = 1_000_000n; // $1
/** A little room under every limit, because prices move a bit before a transaction lands. */
const HEADROOM_BPS = 1n;

export const min = (a: bigint, b: bigint) => (a < b ? a : b);
export const max = (a: bigint, b: bigint) => (a > b ? a : b);
export const pos = (a: bigint) => max(a, 0n);

export const totalOf = (f: Pick<Facts, "cash" | "vaults">) => f.vaults.reduce((sum, v) => sum + v.held, f.cash);
export const freeBps = (v: Pick<Vault, "free" | "totalAssets">) =>
  v.totalAssets === 0n ? BPS : min((v.free * BPS) / v.totalAssets, BPS);
export const lossBps = (v: Pick<Vault, "price" | "peakPrice">) =>
  v.peakPrice === 0n || v.price >= v.peakPrice ? 0n : ((v.peakPrice - v.price) * BPS) / v.peakPrice;
export const isLost = (f: Facts, v: Vault) => v.ok && lossBps(v) > BigInt(f.limits.maxLossBps);
/** Money that can come back today. */
export const onDemand = (v: Vault) => (v.ok && !v.term ? min(v.held, v.reach) : 0n);
export const vaultOf = (f: Facts, address: Address) => f.vaults.find((v) => v.address.toLowerCase() === address.toLowerCase());

/** The next date of a repeating bill. Same rule as the contract's calendar. */
export function nextDue(b: Pick<Bill, "due" | "repeat" | "day">): number {
  if (b.repeat === 1) return b.due + 7 * DAY;
  const d = new Date(b.due * 1000);
  const [y, m] = [d.getUTCFullYear(), d.getUTCMonth()];
  const last = new Date(Date.UTC(y, m + 2, 0)).getUTCDate();
  return Date.UTC(y, m + 1, Math.min(b.day, last), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()) / 1000;
}

/** Every payment that falls due up to a point in time, repeats included, in order. */
export function upcoming(bills: Bill[], until: number): { time: number; bill: Bill }[] {
  const list: { time: number; bill: Bill }[] = [];
  for (const bill of bills) {
    for (let due = bill.due; due <= until; due = nextDue({ ...bill, due })) {
      list.push({ time: due, bill });
      if (bill.repeat === 0) break;
    }
  }
  return list.sort((a, b) => a.time - b.time);
}

export const billsDue = (f: Pick<Facts, "bills">, until: number) =>
  upcoming(f.bills, until).reduce((sum, x) => sum + x.bill.amount, 0n);

/** Cash the contract wants to see after a deposit: the reserve plus the bills of the next days. */
export function cashFloor(f: Facts): { reserve: bigint; bills: bigint; total: bigint } {
  const reserve = (totalOf(f) * BigInt(f.limits.minCashBps) + BPS - 1n) / BPS;
  const bills = billsDue(f, f.now + f.limits.billDays * DAY);
  return { reserve, bills, total: reserve + bills };
}

export type Rung = { time: number; kind: "bill" | "payday"; label: string; amount: bigint; after: bigint };

/** The coming weeks as a list of bills and paydays, with the money within reach after each one. */
export function ladder(f: Facts, until = f.now + 100 * DAY): { start: bigint; rungs: Rung[] } {
  const ready = f.exits.filter((e) => e.state === "ready").reduce((s, e) => s + e.value, 0n);
  const start = f.vaults.reduce((s, v) => s + onDemand(v), f.cash + ready);
  const events = [
    ...f.exits.filter((e) => e.state === "waiting" && e.payday !== null && e.payday <= until)
      .map((e) => ({ time: e.payday!, kind: "payday" as const, label: vaultOf(f, e.vault)?.name ?? "Vault", amount: e.value })),
    ...upcoming(f.bills, until).map(({ time, bill }) => ({ time, kind: "bill" as const, label: bill.label, amount: bill.amount })),
  ].sort((a, b) => a.time - b.time); // a payday on the same second comes first, because the sort is stable
  let after = start;
  return { start, rungs: events.map((e) => ({ ...e, after: (after += e.kind === "bill" ? -e.amount : e.amount) })) };
}

/** The first bill that the money within reach would not cover. */
export const firstGap = (f: Facts, until?: number) => ladder(f, until).rungs.find((r) => r.kind === "bill" && r.after < 0n) ?? null;

const sumBy = (f: Facts, pick: (v: Vault) => boolean) => f.vaults.filter(pick).reduce((s, v) => s + v.held, 0n);

/** The most that can go into a vault now, and what stops more. The contract enforces the caps, the rest are house rules. */
export function room(f: Facts, v: Vault): { most: bigint; because: string; shut: boolean } {
  const none = (because: string) => ({ most: 0n, because, shut: true });
  if (!v.ok) return none("it is not reporting a price");
  if (isLost(f, v)) return none("its share price fell past the loss limit");
  if (!v.takesDeposits) return none("it is not taking deposits now");
  if (!v.term && freeBps(v) < MIN_FREE_BPS) return none("under 5% of the vault is free cash");

  const total = totalOf(f);
  const share = (bps: number) => (total * BigInt(bps)) / BPS;
  const limits: [bigint, string][] = [
    [share(v.maxBps) - v.held, `its own cap of ${v.maxBps / 100}%`],
    [f.cash - cashFloor(f).total, "the cash that has to stay for the reserve and coming bills"],
  ];
  if (v.group) {
    const g = f.groups[v.group];
    limits.push([share(g?.maxBps ?? 0) - sumBy(f, (x) => x.group === v.group), `the ${(g?.maxBps ?? 0) / 100}% cap shared by ${g?.name ?? "its group"}`]);
  }
  if (v.term) {
    limits.push([share(f.limits.maxTermBps) - sumBy(f, (x) => x.term), `the ${f.limits.maxTermBps / 100}% cap on vaults that pay on fixed dates`]);
    // Money put in now is out of reach until the next payday, so every bill before that must be covered without it.
    const { start, rungs } = ladder(f, v.payout?.payday ?? f.now + 100 * DAY);
    limits.push([rungs.reduce((low, r) => min(low, r.after), start), "the bills due before its next payday"]);
  } else {
    limits.push([(v.free * EXIT_SHARE_BPS) / BPS - v.held, "the rule to hold at most a quarter of a vault's free cash"]);
  }
  const [most, because] = limits.reduce((a, b) => (b[0] < a[0] ? b : a));
  return { most: pos(most - (total * HEADROOM_BPS) / BPS - 1n), because, shut: false };
}

const usd = (v: bigint) => `$${(Number(v) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

/** Plays actions through in order and says in plain words what does not work. The facts passed in stay untouched. */
export function apply(f: Facts, actions: Action[]): { facts: Facts; problems: string[] } {
  const g: Facts = { ...f, vaults: f.vaults.map((v) => ({ ...v })), bills: f.bills.map((b) => ({ ...b })), exits: f.exits.map((e) => ({ ...e })) };
  const problems: string[] = [];
  for (const a of actions) {
    const problem = applyOne(g, a);
    if (problem) problems.push(problem);
  }
  return { facts: g, problems };
}

function applyOne(g: Facts, a: Action): string | null {
  if (a.kind === "pay") {
    const i = g.bills.findIndex((b) => b.id === a.bill);
    const b = g.bills[i];
    if (!b) return `There is no bill ${a.bill}.`;
    if (b.due > g.now) return `${b.label} is not due yet.`;
    if (g.cash < b.amount) return `${b.label} needs ${usd(b.amount)}, but only ${usd(g.cash)} is in cash.`;
    g.cash -= b.amount;
    if (b.repeat === 0) g.bills.splice(i, 1);
    else b.due = nextDue(b);
    return null;
  }

  const v = vaultOf(g, a.vault);
  if (!v) return `${a.vault} is not an approved vault.`;

  if (a.kind === "collect" || a.kind === "cancel") {
    const i = g.exits.findIndex((e) => e.id === a.id && vaultOf(g, e.vault) === v);
    const e = g.exits[i];
    if (!e) return `There is no such exit request at ${v.name}.`;
    if (a.kind === "collect") {
      if (e.state === "waiting") return `The request at ${v.name} has not been paid yet.`;
      if (e.state === "ready") {
        g.cash += e.value;
        v.held -= e.value;
        v.queued -= e.value;
      }
    } else {
      if (e.state !== "waiting") return `The request at ${v.name} is already paid.`;
      if (e.byOwner) return `The owner made the request at ${v.name}, so only the owner can take it back.`;
      v.queued -= e.value;
    }
    g.exits.splice(i, 1);
    return null;
  }

  if (a.amount < MIN_MOVE) return `${v.name}: amounts under $1 are not worth a transaction.`;
  if (a.kind === "deposit") {
    const r = room(g, v);
    if (a.amount > r.most) {
      return r.most < MIN_MOVE
        ? `Nothing can go into ${v.name} now: ${r.because}.`
        : `${usd(a.amount)} is too much for ${v.name}. At most ${usd(r.most)} fits, because of ${r.because}.`;
    }
    g.cash -= a.amount;
    v.held += a.amount;
    v.totalAssets += a.amount;
    if (!v.term) {
      v.free += a.amount;
      v.reach += a.amount;
    }
    return null;
  }
  if (!v.ok) return `${v.name} is not answering, so nothing can be moved out now.`;
  if (a.kind === "pull") {
    if (v.term) return `${v.name} pays only on fixed dates. Ask for an exit instead.`;
    const most = onDemand(v);
    if (a.amount > most) return `Only ${usd(most)} can leave ${v.name} today.`;
    g.cash += a.amount;
    v.held -= a.amount;
    v.free = pos(v.free - a.amount);
    v.reach -= a.amount;
    v.totalAssets = pos(v.totalAssets - a.amount);
    return null;
  }
  if (!v.term) return `${v.name} pays any day. Pull the money instead of asking for an exit.`;
  const idle = v.held - v.queued;
  if (a.amount > idle) return `Only ${usd(idle)} at ${v.name} is not queued to leave yet.`;
  if (!v.payout) return `${v.name} is not taking exit requests now.`;
  v.queued += a.amount;
  g.exits.push({ vault: v.address, id: -1n, value: a.amount, state: "waiting", payday: v.payout.payday, byOwner: false });
  return null;
}

/**
 * A fingerprint of everything that could change a decision, in coarse steps. The agent stores the one its decision
 * leaves behind, and thinks again only when the live one is different.
 */
export function situation(f: Facts): Hex {
  const total = totalOf(f);
  const step = (part: bigint, bps: number) => (total === 0n ? 0 : Math.round(Number((part * BPS) / total) / bps));
  const level = (value: bigint, marks: number[]) => marks.filter((m) => value >= BigInt(m)).length;
  return keccak256(toHex(JSON.stringify([
    Object.values(f.limits),
    Object.entries(f.groups).map(([id, g]) => [id, g.maxBps]),
    f.vaults.map((v) => [
      v.address.toLowerCase(), v.maxBps, v.group, v.ok, v.takesDeposits, step(v.held, 500),
      level(lossBps(v), [10, 50, 100, 300]),
      v.term
        ? [v.payout?.payday ?? 0, v.payout !== null && v.payout.noticeBy - f.now < 2 * DAY]
        : level(freeBps(v), [500, 1_000, 2_500, 5_000]),
    ]),
    step(pos(f.cash - cashFloor(f).total), 500),
    f.bills.map((b) => [b.id, b.due, String(b.amount)]).sort(([a], [b]) => Number(a) - Number(b)),
    [...new Set(f.exits.map((e) => `${e.vault.toLowerCase()} ${e.payday} ${e.state}`))].sort(),
  ])));
}
