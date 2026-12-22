// What an owner can set, as typed into the form, and what comes of it: problems, lines to read, calls to sign and the
// treasury as it would be. Opening a treasury and changing one go through the same code.
import { encodeFunctionData, isAddress, zeroAddress, type Address, type Hex } from "viem";
import { treasuryAbi } from "./abi.ts";
import { DAY, REPEATS, type Bill, type Facts, type Limits } from "./facts.ts";
import { longDay, shortName, whole } from "./format.ts";
import { DEFAULT_LIMITS, toBill, type Deployment, type NewBill, type Terms } from "./treasury.ts";
import { LIMIT_WORDS } from "./words.ts";

export type BillInput = { label: string; to: string; usd: string; date: string; repeat: 0 | 1 | 2 };
export type LimitInputs = Record<keyof Limits, string>;
export type Rules = {
  mandate: string;
  limits: LimitInputs;
  caps: Record<Address, string>;
  groups: Record<number, string>;
  /** Ids of bills to cancel. */
  dropped: number[];
  /** Bills to add. */
  added: BillInput[];
};

const text = (bps: number) => String(bps / 100);

export const rulesOf = (f: Facts): Rules => ({
  mandate: f.mandate,
  limits: {
    minCashBps: text(f.limits.minCashBps), maxLossBps: text(f.limits.maxLossBps), dailyCostBps: text(f.limits.dailyCostBps),
    maxTermBps: text(f.limits.maxTermBps), billDays: String(f.limits.billDays),
  },
  caps: Object.fromEntries(f.vaults.map((v) => [v.address, text(v.maxBps)])),
  groups: Object.fromEntries(Object.entries(f.groups).map(([g, x]) => [g, text(x.maxBps)])),
  dropped: [], added: [],
});

/** A number as people type it, with a point or a comma. */
const number = (s: string) => (/^\d+([.,]\d+)?$/.test(s.trim()) ? Number(s.trim().replace(",", ".")) : NaN);
const toBps = (s: string) => {
  const n = number(s);
  return n >= 0 && n <= 100 ? Math.round(n * 100) : null;
};
/** Dollars as typed, thousands separators allowed. Null when it is not an amount above zero. */
export function toUnits(s: string): bigint | null {
  const plain = s.trim().replace(/[\s$]/g, "").replace(/,(?=\d{3}(\D|$))/g, "").replace(",", ".");
  if (!/^\d{1,12}(\.\d{1,6})?$/.test(plain)) return null;
  const [a, b = ""] = plain.split(".");
  const v = BigInt(a) * 1_000_000n + BigInt(b.padEnd(6, "0"));
  return v > 0n ? v : null;
}
/** Reads a date like 2027-02-01 as nine in the morning UTC. */
export const dueDate = (date: string) => (/^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T09:00:00Z`) / 1000 : NaN);
export const isoDay = (time: number) => new Date(time * 1000).toISOString().slice(0, 10);
const bytes = (s: string) => new TextEncoder().encode(s).length;

export type Change = { problems: string[]; lines: string[]; calls: Hex[]; after: Facts; terms: Terms };

export function change(f: Facts, r: Rules): Change {
  const problems: string[] = [], lines: string[] = [], calls: Hex[] = [];
  const call = (...args: Parameters<typeof encodeFunctionData<typeof treasuryAbi>>) => calls.push(encodeFunctionData(...args));
  const after: Facts = { ...f, limits: { ...f.limits }, groups: { ...f.groups }, vaults: f.vaults.map((v) => ({ ...v })), bills: [...f.bills] };

  const mandate = r.mandate.trim();
  if (mandate !== f.mandate) {
    if (!mandate) problems.push("Write at least one sentence for the agent.");
    else if (bytes(mandate) > 1_200) problems.push("The instructions are too long for the contract. Keep them under 1,200 letters.");
    else {
      call({ abi: treasuryAbi, functionName: "setMandate", args: [mandate] });
      lines.push("New instructions for the agent");
      Object.assign(after, { mandate, mandateVersion: f.mandateVersion + 1 });
    }
  }

  let limitsChanged = false;
  for (const [key, name, show] of LIMIT_WORDS) {
    const n = number(r.limits[key]);
    const value = key === "billDays" ? (Number.isInteger(n) && n >= 0 && n <= 366 ? n : null) : toBps(r.limits[key]);
    if (value === null) {
      problems.push(key === "billDays" ? "Bills can be covered for 0 to 366 days." : `${name}: a share between 0 and 100%.`);
      continue;
    }
    if (value === f.limits[key]) continue;
    after.limits[key] = value;
    limitsChanged = true;
    lines.push(`${name}: ${show(f.limits[key])} to ${show(value)}`);
  }
  if (limitsChanged) call({ abi: treasuryAbi, functionName: "setLimits", args: [after.limits] });

  for (const v of after.vaults) {
    const cap = toBps(r.caps[v.address] ?? text(v.maxBps));
    if (cap === null) problems.push(`${shortName(v.name)}: a cap between 0 and 100%.`);
    else if (cap !== v.maxBps) {
      call({ abi: treasuryAbi, functionName: "setVault", args: [v.address, cap, v.group] });
      lines.push(`${shortName(v.name)}: at most ${v.maxBps / 100}% to ${cap / 100}%`);
      v.maxBps = cap;
    }
  }
  for (const [id, group] of Object.entries(after.groups)) {
    const cap = toBps(r.groups[Number(id)] ?? text(group.maxBps));
    if (cap === null) problems.push(`${group.name}: a cap between 0 and 100%.`);
    else if (cap !== group.maxBps) {
      call({ abi: treasuryAbi, functionName: "setGroupCap", args: [Number(id), cap] });
      lines.push(`${group.name} together: at most ${group.maxBps / 100}% to ${cap / 100}%`);
      after.groups[Number(id)] = { ...group, maxBps: cap };
    }
  }

  for (const id of r.dropped) {
    const b = after.bills.find((x) => x.id === id);
    if (!b) continue;
    call({ abi: treasuryAbi, functionName: "cancelBill", args: [id] });
    lines.push(`Cancel ${b.label}, ${whole(b.amount)}`);
    after.bills = after.bills.filter((x) => x !== b);
  }
  const bills: NewBill[] = [];
  r.added.forEach((b, i) => {
    const name = b.label.trim() || `Bill ${i + 1}`;
    const amount = toUnits(b.usd), due = dueDate(b.date);
    const wrong = [
      ...(b.label.trim() ? [] : [`${name}: give it a name.`]),
      ...(amount === null ? [`${name}: how much is it?`] : []),
      ...(isAddress(b.to.trim(), { strict: false }) && b.to.trim() !== zeroAddress ? [] : [`${name}: who gets paid? It needs an address that starts with 0x.`]),
      ...(due > f.now ? [] : [`${name}: the first date has to be after today.`]),
    ];
    if (amount !== null && due > f.now) {
      after.bills.push({ id: -1 - i, to: b.to as Address, label: name, amount, due, repeat: b.repeat, day: new Date(due * 1000).getUTCDate() } satisfies Bill);
    }
    if (wrong.length) return void problems.push(...wrong);
    const bill: NewBill = { to: b.to.trim() as Address, amount: amount!, due, repeat: b.repeat, label: name };
    bills.push(bill);
    call({ abi: treasuryAbi, functionName: "addBill", args: [toBill(bill)] });
    lines.push(`New bill: ${name}, ${whole(bill.amount)}, ${b.repeat === 0 ? "once on" : `${REPEATS[b.repeat]} from`} ${longDay(due)}`);
  });
  if (after.bills.length > 16) problems.push("A treasury can hold 16 bills at most.");

  return {
    problems, lines, calls, after,
    terms: {
      mandate, bills, limits: after.limits,
      caps: Object.fromEntries(after.vaults.map((v) => [v.address, v.maxBps])),
      groupCaps: Object.values(after.groups).map((g) => g.maxBps),
    },
  };
}

/** An empty treasury with the vaults on offer, to try rules on before one is opened. */
export function blank(offered: Facts, d: Deployment, cash: bigint): Facts {
  return {
    ...offered, cash, mandate: "", mandateVersion: 0, limits: { ...DEFAULT_LIMITS }, costLeft: 0n, bills: [], exits: [],
    groups: Object.fromEntries(d.groups.map((g, i) => [i + 1, { ...g }])),
    vaults: offered.vaults.map((v) => {
      const known = d.vaults.find((x) => x.address.toLowerCase() === v.address.toLowerCase());
      return { ...v, held: 0n, queued: 0n, maxBps: known?.maxBps ?? v.maxBps, group: known?.group ?? v.group };
    }),
  };
}

/** A bill to start filling in: first of next month, monthly. */
export function newBill(now: number): BillInput {
  const d = new Date(now * 1000);
  return { label: "", to: "", usd: "", date: isoDay(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / 1000), repeat: 2 };
}

export const inDays = (time: number, now: number) => Math.max(0, Math.round((time - now) / DAY));
