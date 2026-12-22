// Turns a treasury into the short report the model reads. Amounts are dollars, dates are UTC.
import {
  DAY, REPEATS, cashFloor, ladder, lossBps, max, pos, room, totalOf, vaultOf, type Action, type Facts, type Rung,
} from "./facts.ts";
import type { Note, Step } from "./planner.ts";
import { MOVE_KINDS, type Decision } from "./treasury.ts";

export const dollars = (v: bigint) => Math.round(Number(v) / 1e4) / 100;
export const say = (v: bigint) => `$${dollars(v).toLocaleString("en-US")}`;
const percent = (part: bigint, whole: bigint) => (whole === 0n ? 0 : Math.round(Number((part * 100_000n) / whole)) / 1000);
export const day = (time: number) => `${new Date(time * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC`;
const inDays = (time: number, now: number) => Math.round(((time - now) / DAY) * 10) / 10;

/** Short ids are easier to get right than addresses. */
export const vaultId = (f: Facts, address: string) => `v${f.vaults.findIndex((v) => v.address.toLowerCase() === address.toLowerCase()) + 1}`;
export const vaultById = (f: Facts, id: string) => f.vaults[Number(/^v(\d+)$/.exec(id.trim())?.[1] ?? 0) - 1];

export function describe(f: Facts, a: Action): string {
  if (a.kind === "pay") {
    const b = f.bills.find((x) => x.id === a.bill);
    return `Pay ${b?.label ?? `bill ${a.bill}`}${b ? `, ${say(b.amount)}` : ""}`;
  }
  const name = vaultOf(f, a.vault)?.name ?? a.vault;
  if (a.kind === "collect") return `Collect the exit from ${name}`;
  if (a.kind === "cancel") return `Take back the exit request at ${name}`;
  const amount = say(a.amount);
  if (a.kind === "deposit") return `Put ${amount} into ${name}`;
  if (a.kind === "pull") return `Bring ${amount} back from ${name}`;
  return `Ask ${name} for ${amount} on its next payday`;
}

const rung = (f: Facts) => (r: Rung) => ({
  date: day(r.time), in_days: inDays(r.time, f.now), what: r.kind === "bill" ? `bill: ${r.label}` : `payday: ${r.label}`,
  amount: r.kind === "bill" ? -dollars(r.amount) : dollars(r.amount), within_reach_after: dollars(r.after),
});

/** The state of the treasury in words and numbers, with the sums already done. */
export function report(f: Facts) {
  const total = totalOf(f);
  const floor = cashFloor(f);
  const { start, rungs } = ladder(f);
  return {
    now: day(f.now),
    total: dollars(total),
    cash: dollars(f.cash),
    cash_that_must_stay: { reserve: dollars(floor.reserve), bills_of_next_days: dollars(floor.bills), days: f.limits.billDays, together: dollars(floor.total) },
    spare_cash: dollars(pos(f.cash - floor.total)),
    vaults: f.vaults.map((v) => {
      const r = room(f, v);
      const group = v.group ? f.groups[v.group] : null;
      return {
        id: vaultId(f, v.address),
        name: v.name,
        pays: v.term ? "on fixed dates, and only if asked in time" : "any day, as far as it has free cash",
        ...(v.ok ? {} : { warning: "not reporting a price, counted as zero" }),
        yield_a_year: v.apy === null ? "unknown" : `${(v.apy * 100).toFixed(1)}%`,
        held: dollars(v.held),
        share_of_treasury: `${percent(v.held, total)}%`,
        ...(v.term
          ? {
            queued_to_leave: dollars(v.queued),
            next_payout: v.payout
              ? { ask_by: day(v.payout.noticeBy), days_left_to_ask: inDays(v.payout.noticeBy, f.now), paid_on: day(v.payout.payday) }
              : "not taking exit requests now",
          }
          : { can_leave_today: dollars(v.held < v.reach ? v.held : v.reach), free_cash_in_vault: `${percent(v.free, max(v.totalAssets, 1n))}% of its size`, vault_free_cash: dollars(v.free) }),
        vault_size: dollars(v.totalAssets),
        below_its_highest_price: `${Number(lossBps(v)) / 100}%`,
        ...(group ? { same_loans_as: group.name, group_cap: `${group.maxBps / 100}% of the treasury` } : {}),
        most_you_can_add: dollars(r.most),
        because_of: r.because,
      };
    }),
    bills: f.bills.map((b) => ({
      id: b.id, label: b.label, amount: dollars(b.amount), due: day(b.due), in_days: inDays(b.due, f.now), repeats: REPEATS[b.repeat],
    })),
    exits_under_way: f.exits.filter((e) => e.state === "waiting").map((e) => ({
      vault: vaultId(f, e.vault), amount: dollars(e.value), paid_on: e.payday ? day(e.payday) : "unknown", asked_by: e.byOwner ? "owner" : "you",
    })),
    money_within_reach: { now: dollars(start), next_100_days: rungs.slice(0, 24).map(rung(f)) },
  };
}

export type Past = Pick<Decision, "time" | "byAgent" | "reason" | "moves">;

export function brief(f: Facts, opts: { must?: Step[]; before?: Facts; next?: Step[]; notes?: Note[]; recent?: Past[] } = {}): string {
  const { must = [], before = f, next = [], notes = [], recent = [] } = opts;
  const steps = (list: Step[], g: Facts) => list.map((s) => `${describe(g, s)}: ${s.why}`);
  return JSON.stringify({
    ...(must.length ? { done_first_by_code: steps(must, before) } : {}),
    ...(next.length ? { due_at_the_next_visit: steps(next, f) } : {}),
    treasury: report(f),
    ...(notes.length ? { remarks: notes.map((n) => `${n.name}: ${n.text}`) } : {}),
    limits: {
      reserve: `${f.limits.minCashBps / 100}%`, stop_after_loss: `${f.limits.maxLossBps / 100}%`,
      fixed_date_vaults_together: `${f.limits.maxTermBps / 100}%`,
    },
    recent_decisions: recent.map((d) => ({
      when: day(d.time), by: d.byAgent ? "you" : "owner", reason: d.reason ?? "not readable",
      moves: d.moves.map((m) => `${MOVE_KINDS[m.kind]} ${say(m.amount)} ${vaultOf(f, m.target)?.name ?? ""}`.trim()),
    })),
  }, null, 1);
}

/** Compares before and after in the few numbers that matter, for the answer to a trial run. */
export function outcome(f: Facts) {
  const total = totalOf(f);
  const { rungs } = ladder(f);
  const low = rungs.reduce<Rung | null>((l, r) => (l === null || r.after < l.after ? r : l), null);
  const earning = f.vaults.reduce((s, v) => s + (v.apy ?? 0) * Number(v.held), 0);
  return {
    cash: dollars(f.cash),
    spare_cash: dollars(pos(f.cash - cashFloor(f).total)),
    held: Object.fromEntries(f.vaults.filter((v) => v.held > 0n).map((v) => [vaultId(f, v.address), `${say(v.held)} (${percent(v.held, total)}%)`])),
    yield_on_everything: `${total === 0n ? 0 : Math.round((earning / Number(total)) * 10_000) / 100}% a year`,
    lowest_point: low ? { date: day(low.time), after: low.label, within_reach: dollars(low.after) } : "no bills or paydays ahead",
  };
}

