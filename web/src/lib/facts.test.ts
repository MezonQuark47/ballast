import { test } from "node:test";
import assert from "node:assert/strict";
import { DAY, apply, billsDue, firstGap, ladder, nextDue, room, situation, totalOf } from "./facts.ts";
import { NOW, bill, dollars as d, exit, facts, termVault, vault } from "./samples.ts";

const day = (y: number, m: number, n: number) => Date.UTC(y, m - 1, n, 9) / 1000;

test("monthly bills keep their day, and use the last day of a shorter month", () => {
  const next = (due: number, want: number) => nextDue({ due, repeat: 2, day: want });
  assert.equal(next(day(2026, 12, 31), 31), day(2027, 1, 31));
  assert.equal(next(day(2027, 1, 31), 31), day(2027, 2, 28));
  assert.equal(next(day(2027, 2, 28), 31), day(2027, 3, 31));
  assert.equal(next(day(2028, 1, 30), 30), day(2028, 2, 29));
  assert.equal(nextDue({ due: NOW, repeat: 1, day: 1 }), NOW + 7 * DAY);
});

test("counts every repeat of a bill", () => {
  const f = facts({ bills: [bill(1, 100, 1, { repeat: 1 }), bill(2, 50, 3)] });
  assert.equal(billsDue(f, NOW + 15 * DAY), d(350));
});

test("the ladder shows the money within reach after each event", () => {
  const f = facts({
    cash: d(1_000), vaults: [vault(1, { held: d(2_000), reach: d(1_500) }), termVault(2, { held: d(4_000), queued: d(3_000) })],
    exits: [exit(2, 3_000, 9)], bills: [bill(1, 2_000, 5), bill(2, 3_000, 9)],
  });
  const { start, rungs } = ladder(f);
  assert.equal(start, d(2_500));
  assert.deepEqual(rungs.map((r) => [r.kind, r.after]), [["bill", d(500)], ["payday", d(3_500)], ["bill", d(500)]]);
  assert.equal(firstGap(f), null);
  assert.equal(firstGap({ ...f, exits: [] })?.label, "Bill 2");
});

test("room names the limit that binds", () => {
  const base = { cash: d(10_000) };
  const ask = (over: Parameters<typeof facts>[0], i = 0) => { const f = facts({ ...base, ...over }); return room(f, f.vaults[i]); };
  assert.match(ask({ vaults: [vault(1)] }).because, /own cap of 40%/);
  assert.match(ask({ vaults: [vault(1, { maxBps: 9_000 })] }).because, /has to stay/);
  assert.match(ask({ vaults: [vault(1, { free: d(4_000), totalAssets: d(10_000) })] }).because, /quarter/);
  assert.match(ask({ vaults: [vault(1, { free: d(10) })] }).because, /5%/);
  assert.match(ask({ vaults: [vault(1, { price: 980_000n })] }).because, /loss limit/);
  assert.match(ask({ vaults: [vault(1, { ok: false })] }).because, /not reporting/);
  assert.match(ask({ vaults: [vault(1, { takesDeposits: false })] }).because, /not taking deposits/);
  assert.match(ask({ vaults: [termVault(1)] }).because, /fixed dates/);
  const shared = ask({ groups: { 1: { name: "Consumer credit", maxBps: 2_000 } }, vaults: [vault(1, { group: 1 }), vault(2, { group: 1, held: d(1_000) })] });
  assert.match(shared.because, /20% cap shared by Consumer credit/);
  assert.equal(shared.most, d(1_200) - d(1.1) - 1n); // 20% of 11,000 less the 1,000 already there, and a little headroom
});

test("a term vault only takes money that no bill needs before its payday", () => {
  const f = facts({ cash: d(10_000), limits: { ...facts().limits, minCashBps: 0 }, vaults: [termVault(1)], bills: [bill(1, 8_500, 20)] });
  const r = room(f, f.vaults[0]);
  assert.match(r.because, /before its next payday/);
  assert.ok(r.most < d(1_500) && r.most > d(1_490));
  assert.match(apply(f, [{ kind: "deposit", vault: f.vaults[0].address, amount: d(2_000) }]).problems[0], /At most \$1,49\d/);
});

test("plays actions through without touching the original", () => {
  const f = facts({ cash: d(1_000), vaults: [vault(1, { held: d(9_000) }), termVault(2, { held: d(2_000) })], bills: [bill(1, 1_500, 0, { repeat: 2, day: 22 })] });
  const [a, b] = f.vaults.map((v) => v.address);
  const r = apply(f, [
    { kind: "pull", vault: a, amount: d(1_000) },
    { kind: "pay", bill: 1 },
    { kind: "ask", vault: b, amount: d(500) },
  ]);
  assert.deepEqual(r.problems, []);
  assert.equal(r.facts.cash, d(500));
  assert.equal(r.facts.bills[0].due, NOW + 31 * DAY);
  assert.equal(r.facts.vaults[1].queued, d(500));
  assert.equal(totalOf(r.facts), d(10_500));
  assert.equal(f.cash, d(1_000));
  assert.equal(f.bills[0].due, NOW);
});

test("says why an action does not work", () => {
  const f = facts({ cash: d(100), vaults: [vault(1, { held: d(50) }), termVault(2, { held: d(50) })], bills: [bill(1, 10, 2)], exits: [exit(2, 20, 9, { byOwner: true })] });
  const [a, b] = f.vaults.map((v) => v.address);
  const why = (x: Parameters<typeof apply>[1][number]) => apply(f, [x]).problems[0];
  assert.match(why({ kind: "pull", vault: b, amount: d(5) }), /fixed dates/);
  assert.match(why({ kind: "ask", vault: a, amount: d(5) }), /any day/);
  assert.match(why({ kind: "pull", vault: a, amount: d(51) }), /Only \$50/);
  assert.match(why({ kind: "pay", bill: 1 }), /not due/);
  assert.match(why({ kind: "pay", bill: 7 }), /no bill/);
  assert.match(why({ kind: "cancel", vault: b, id: 2n }), /only the owner/);
  assert.match(why({ kind: "collect", vault: b, id: 2n }), /not been paid/);
  assert.match(why({ kind: "deposit", vault: "0x00000000000000000000000000000000000000ff", amount: d(5) }), /not an approved/);
  assert.match(why({ kind: "deposit", vault: a, amount: 5n }), /under \$1/);
});

test("the fingerprint ignores noise and notices what matters", () => {
  const f = facts({ cash: d(50_000), vaults: [vault(1, { held: d(50_000) }), termVault(2)], bills: [bill(1, 10, 20)] });
  const same = situation(f);
  const [a, b] = f.vaults;
  assert.equal(situation({ ...f, now: f.now + 600, block: 5, cash: d(50_020) }), same);
  assert.notEqual(situation({ ...f, cash: d(80_000) }), same);
  assert.notEqual(situation({ ...f, vaults: [{ ...a, free: d(200_000) }, b] }), same);
  assert.notEqual(situation({ ...f, vaults: [{ ...a, price: 994_000n }, b] }), same);
  assert.notEqual(situation({ ...f, now: b.payout!.noticeBy - DAY }), same); // the deadline is close
  assert.notEqual(situation({ ...f, bills: [] }), same);
  assert.notEqual(situation({ ...f, limits: { ...f.limits, maxTermBps: 1 } }), same);
});
