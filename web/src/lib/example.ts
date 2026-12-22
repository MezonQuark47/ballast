// The demo company worked out on paper: used while the live one cannot be read, and in tests.
import { zeroAddress } from "viem";
import { CASH, GROUPS, VAULTS, nextWeekday, terms } from "./demo.ts";
import { DAY, apply, type Facts } from "./facts.ts";
import { plan } from "./planner.ts";

const address = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as const;

export function example(now: number): Facts {
  const t = terms(now, {});
  const start: Facts = {
    address: address(0xba), owner: address(0x0e), agent: address(0xa9), now, block: 0, cash: CASH,
    limits: t.limits, groups: { 1: GROUPS[0] }, mandate: t.mandate, mandateVersion: 1, costLeft: 60_000_000n,
    vaults: VAULTS.map((v, i) => {
      const free = v.term ? 0n : (v.size * (100n - v.lentPercent)) / 100n;
      return {
        address: address(i + 1), name: v.name, term: v.term, group: v.group, maxBps: v.maxBps, ok: true,
        held: 0n, queued: 0n, price: 1_000_000n, peakPrice: 1_000_000n, totalAssets: v.size, free, reach: free, steps: [],
        apy: (Number(v.rate) / 1e4) * (Number(v.lentPercent) / 100), takesDeposits: true,
        payout: v.term ? { noticeBy: nextWeekday(now + DAY, 5, 12) - DAY, payday: nextWeekday(now + DAY, 5, 12) } : null,
      };
    }),
    bills: t.bills.map((b, i) => ({ id: i + 1, to: b.to, label: b.label, amount: b.amount, due: b.due, repeat: b.repeat, day: new Date(b.due * 1000).getUTCDate() })),
    exits: [],
  };
  // What the mandate asks for: up to a fifth in private credit, the rest where rules would put it.
  const term = start.vaults.find((v) => v.term)!;
  const first = apply(start, [{ kind: "deposit", vault: term.address, amount: 11_000_000_000n }]);
  const p = plan(first.facts);
  return { ...apply(p.after, p.may).facts, agent: start.agent, owner: zeroAddress };
}
