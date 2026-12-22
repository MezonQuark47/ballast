// Things that can happen to a treasury, for the front page. The planner that runs the agent answers them, in the visitor's browser.
import { DAY, apply, onDemand, vaultOf, type Facts, type Vault } from "./facts.ts";
import { longDay, shortName, whole } from "./format.ts";
import { plan, type Step } from "./planner.ts";

export const EVENTS = { payday: "Jump to payday", dry: "Run a vault dry", loss: "Break a loan", income: "Bring in $10,000" } as const;
export type Event = keyof typeof EVENTS;
export type Told = { what: string; hit: Facts; steps: Step[]; after: Facts };

const change = (f: Facts, v: Vault, over: Partial<Vault>): Facts => ({ ...f, vaults: f.vaults.map((x) => (x === v ? { ...x, ...over } : x)) });
const largest = (f: Facts) => f.vaults.filter((v) => !v.term && v.ok && onDemand(v) > 0n).sort((a, b) => (a.held < b.held ? 1 : -1));

function hit(f: Facts, event: Event): { what: string; facts: Facts } | null {
  if (event === "income") return { what: "A customer pays. $10,000 lands in cash.", facts: { ...f, cash: f.cash + 10_000_000_000n } };
  if (event === "payday") {
    const next = [...f.bills].sort((a, b) => (a.amount < b.amount ? 1 : -1))[0];
    if (!next) return null;
    const now = Math.max(next.due, f.now + 1);
    return {
      what: `It is ${longDay(now)}. ${next.label} is due.`,
      facts: {
        ...f, now,
        exits: f.exits.map((e) => (e.payday !== null && e.payday <= now ? { ...e, state: "ready" as const } : e)),
        // The demo's term vault pays every week.
        vaults: f.vaults.map((v) => {
          if (!v.payout) return v;
          const weeks = Math.max(0, Math.ceil((now - v.payout.noticeBy) / (7 * DAY))) * 7 * DAY;
          return { ...v, payout: { noticeBy: v.payout.noticeBy + weeks, payday: v.payout.payday + weeks } };
        }),
      },
    };
  }
  const [first, second] = largest(f);
  if (event === "dry") {
    if (!first) return null;
    const free = (first.held * 14n) / 10n;
    return { what: `The biggest lender leaves ${shortName(first.name)}. ${whole(free)} is left in it for everybody.`, facts: change(f, first, { free, reach: free }) };
  }
  const v = second ?? first;
  if (!v) return null;
  const cut = (x: bigint) => (x * 97n) / 100n;
  return { what: `A borrower stops paying. ${shortName(v.name)} is worth 3% less.`, facts: change(f, v, { price: cut(v.price), held: cut(v.held), totalAssets: cut(v.totalAssets) }) };
}

const plain = (name: string | undefined) => shortName(name ?? "a vault");
/** One step in a few words, and why it was taken. */
export function tell(f: Facts, s: Step): { did: string; why: string } {
  const why = s.why;
  if (s.kind === "pay") {
    const b = f.bills.find((x) => x.id === s.bill);
    return { did: b ? `Paid ${b.label}, ${whole(b.amount)}` : "Paid a bill", why };
  }
  const name = plain(vaultOf(f, s.vault)?.name);
  if (s.kind === "collect") return { did: `Collected the payout from ${name}`, why };
  if (s.kind === "cancel") return { did: `Took back the request at ${name}`, why };
  if (s.kind === "deposit") return { did: `Put ${whole(s.amount)} into ${name}`, why };
  if (s.kind === "pull") return { did: `Took ${whole(s.amount)} back from ${name}`, why };
  return { did: `Asked ${name} for ${whole(s.amount)} on its next payday`, why };
}

/** Lets something happen and gives what the agent's rules do about it. Null when it cannot happen any more. */
export function whatIf(f: Facts, event: Event): Told | null {
  const h = hit(f, event);
  if (!h) return null;
  const p = plan(h.facts);
  return { what: h.what, hit: h.facts, steps: [...p.must, ...p.may], after: apply(p.after, p.may).facts };
}
