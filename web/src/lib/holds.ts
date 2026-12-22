// Where a treasury's money is, as the seven stacks of discs that hang under the letters: three kinds of cash, then the vaults.
import { DAY, cashFloor, max, min, onDemand, pos, type Facts } from "./facts.ts";
import { shortDay, shortName, whole } from "./format.ts";

export type Hold = {
  name: string;
  amount: bigint;
  /** When the money can be back, in a few words. */
  when: string;
  /** How far down it hangs. Deeper means longer to get back. */
  depth: number;
  colour: string;
  /** The rule behind it. */
  note: string;
};

/** From the light cash to the locked vault, the colours of the evening sky above. */
export const COLOURS = ["#ffe6c2", "#ffcb6e", "#ff9d57", "#ff6a4a", "#ef5480", "#c07be0", "#7f8bff"];

export function holds(f: Facts): Hold[] {
  const floor = cashFloor(f);
  const bills = min(f.cash, floor.bills);
  const reserve = min(f.cash - bills, floor.reserve);
  const cash = 2.7;
  const list: Omit<Hold, "colour">[] = [
    { name: "Reserve", amount: reserve, when: "now", depth: cash, note: `${f.limits.minCashBps / 100}% of everything always stays in cash.` },
    { name: "Bills", amount: bills, when: "now", depth: cash, note: `Set aside for what falls due in the next ${f.limits.billDays} days.` },
    { name: "Spare cash", amount: pos(f.cash - bills - reserve), when: "now", depth: cash, note: "Free to be put to work." },
    ...f.vaults.slice(0, 4).map((v, i) => {
      const cap = `At most ${v.maxBps / 100}% of the treasury may go here.`;
      if (v.term) {
        const next = f.exits.filter((e) => e.vault === v.address && e.payday !== null).sort((a, b) => a.payday! - b.payday!)[0]?.payday ?? v.payout?.payday ?? null;
        const days = next === null ? 30 : Math.max(0, (next - f.now) / DAY);
        return { name: shortName(v.name), amount: v.held, when: next === null ? "no payday announced" : shortDay(next), depth: 7.7 + Math.min(days / 30, 1) * 0.8, note: `Pays on fixed dates only. ${cap}` };
      }
      const back = onDemand(v);
      const stuck = v.held > 0n ? 1 - Number((back * 1000n) / max(v.held, 1n)) / 1000 : 0;
      // Little free cash left in a vault makes a position hang lower before any of it is stuck.
      const tight = v.held > 0n && v.free > 0n ? Math.min(Number((v.held * 1000n) / v.free) / 1000, 1) : 0;
      return {
        name: shortName(v.name), amount: v.held, depth: 5.2 + i * 0.5 + tight * 0.8 + stuck * 1.3,
        when: v.held === 0n || back >= v.held ? "any day" : `${whole(back)} today`,
        note: v.ok ? `${v.apy === null ? "" : `Pays ${(v.apy * 100).toFixed(1)}% a year. `}${cap}` : "Not reporting a price, so it counts as zero.",
      };
    }),
  ];
  return list.map((h, i) => ({ ...h, colour: COLOURS[i] }));
}

/** A round value for one disc: at most about sixty in all, and no stack taller than `most`, so that it hides nothing. */
export function discValue(list: Hold[], most = 26): number {
  const amounts = list.map((h) => Number(h.amount) / 1e6);
  const least = Math.max(amounts.reduce((a, b) => a + b, 0) / 64, Math.max(0, ...amounts) / most);
  if (least <= 0) return 1;
  const ten = 10 ** Math.floor(Math.log10(least));
  return [1, 1.5, 2, 3, 4, 5, 7.5, 10].map((n) => n * ten).find((n) => n >= least)!;
}

export const discs = (list: Hold[], value: number) => list.map((h) => {
  const n = Number(h.amount) / 1e6 / value;
  return { count: n < 0.05 ? 0 : Math.max(1, Math.round(n)), depth: h.depth, colour: h.colour };
});
