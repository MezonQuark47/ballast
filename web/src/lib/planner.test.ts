import { test } from "node:test";
import assert from "node:assert/strict";
import { DAY, totalOf, type Facts } from "./facts.ts";
import { plan, planWithdrawal, type Step } from "./planner.ts";
import { NOW, bill, dollars as d, exit, facts, termVault, vault } from "./samples.ts";

const short = (steps: Step[]) => steps.map((s) => [s.kind, "amount" in s ? s.amount : "id" in s ? s.id : s.bill]);
const near = (a: bigint, b: bigint, by = d(3)) => assert.ok(a - b < by && b - a < by, `${a} is not close to ${b}`);

test("spreads spare cash inside caps and keeps the reserve", () => {
  const p = plan(facts({ cash: d(10_000), vaults: [vault(1), vault(2)] }));
  assert.deepEqual(p.must, []);
  assert.deepEqual(short(p.may), [["deposit", d(3_999) - 1n], ["deposit", d(3_999) - 1n]]);
});

test("pulls out when the share price breaks the loss limit", () => {
  const p = plan(facts({ cash: d(6_000), vaults: [vault(1, { held: d(4_000), price: 980_000n })] }));
  assert.deepEqual(short(p.must), [["pull", d(4_000)]]);
  assert.match(p.notes[0].text, /loss limit/);
  assert.deepEqual(p.may, []);
});

test("shrinks a position that has become hard to exit", () => {
  const p = plan(facts({ cash: d(6_000), vaults: [vault(1, { held: d(4_000), free: d(8_000) })] }));
  assert.deepEqual(short(p.must), [["pull", 2_666_666_667n]]);
});

test("pulls only what is free and says so", () => {
  const p = plan(facts({ cash: d(6_000), vaults: [vault(1, { held: d(4_000), free: d(500) })] }));
  assert.deepEqual(short(p.must), [["pull", d(500)]]);
  assert.match(p.notes[0].text, /retry/);
});

test("no new money for a vault with almost no free cash", () => {
  const p = plan(facts({ cash: d(10_000), vaults: [vault(1, { free: d(200_000) })] }));
  assert.deepEqual([p.must, p.may], [[], []]);
  assert.match(p.notes[0].text, /5%/);
});

test("refills the reserve from the vault that is easiest to leave", () => {
  const p = plan(facts({ cash: d(1_000), vaults: [vault(1, { held: d(3_000) }), vault(2, { held: d(3_500) }), vault(3, { held: d(2_500) })] }));
  assert.deepEqual(short(p.must), [["pull", d(1_000)]]);
  assert.equal("vault" in p.must[0] && p.must[0].vault, vault(2).address);
});

test("a silent vault is left alone and does not stop the rest", () => {
  const p = plan(facts({ cash: d(10_000), vaults: [vault(1, { ok: false, held: 0n }), vault(2)] }));
  assert.equal(p.may.length, 1);
  assert.match(p.notes[0].text, /Not reporting/);
});

test("pays a bill on its day, and gets the cash first", () => {
  const p = plan(facts({ cash: d(500), vaults: [vault(1, { held: d(3_500), maxBps: 10_000 })], bills: [bill(1, 900, 0)] }));
  assert.deepEqual(p.must.map((s) => s.kind), ["pull", "pay"]);
  near(p.after.cash, d(800)); // the reserve is back too
});

test("pays every period that was missed, oldest first", () => {
  const p = plan(facts({ cash: d(5_000), bills: [bill(1, 100, -15, { repeat: 1 }), bill(2, 50, -20)] }));
  assert.deepEqual(short(p.must), [["pay", 2], ["pay", 1], ["pay", 1], ["pay", 1]]);
  assert.equal(p.after.bills[0].due, NOW + 6 * DAY);
});

test("a bill due today is paid even when the reserve is zero and cash is a cent short", () => {
  const p = plan(facts({ cash: d(99.99), limits: { ...facts().limits, minCashBps: 0 }, vaults: [vault(1, { held: d(9_000), maxBps: 10_000 })], bills: [bill(1, 100, 0)] }));
  assert.deepEqual(p.must.map((s) => s.kind), ["pull", "pay"]);
});

test("says so when a due bill cannot be covered", () => {
  const p = plan(facts({ cash: d(10), bills: [bill(1, 100, 0, { label: "Rent" })] }));
  assert.deepEqual(p.must, []);
  assert.ok(p.notes.some((n) => n.name === "Rent" && /not enough cash/.test(n.text)));
});

test("keeps cash for the bills of the coming days", () => {
  const p = plan(facts({ cash: d(10_000), vaults: [vault(1), vault(2)], bills: [bill(1, 5_000, 3)] }));
  const out = short(p.may).reduce((s, [, amount]) => s + (amount as bigint), 0n);
  near(out, d(3_000));
});

test("asks a term vault for an exit when a later bill needs it", () => {
  const f = facts({ cash: d(3_000), vaults: [termVault(1, { held: d(7_000), maxBps: 8_000 })], bills: [bill(1, 5_000, 35, { label: "Tax" })] });
  const p = plan(f);
  assert.deepEqual(short(p.must), [["ask", d(2_000)]]);
  assert.match(p.must[0].why, /Tax would come up short/);
  // Paid after the bill, so asking would not help.
  const late = plan({ ...f, bills: [bill(1, 5_000, 25, { label: "Tax" })] });
  assert.deepEqual(late.must, []);
  assert.ok(late.notes.some((n) => /come up short/.test(n.text)));
});

test("does not ask twice for money that is already on its way", () => {
  const p = plan(facts({
    cash: d(3_000), vaults: [termVault(1, { held: d(7_000), queued: d(2_000), maxBps: 8_000 })],
    exits: [exit(1, 2_000, 30)], bills: [bill(1, 5_000, 35)],
  }));
  assert.deepEqual(p.must, []);
});

test("collects paid exits before anything else", () => {
  const p = plan(facts({
    cash: d(100), limits: { ...facts().limits, minCashBps: 0 }, vaults: [termVault(1, { held: d(2_000), queued: d(2_000), maxBps: 10_000 })],
    exits: [exit(1, 2_000, 0, { state: "ready" })], bills: [bill(1, 1_500, 0)],
  }));
  assert.deepEqual(p.must.map((s) => s.kind), ["collect", "pay"]);
  assert.equal(p.after.cash, d(600));
});

test("leaves a term vault that lost too much", () => {
  const p = plan(facts({ cash: d(8_000), vaults: [termVault(1, { held: d(2_000), queued: d(500), price: 900_000n })], exits: [exit(1, 500, 30)] }));
  assert.deepEqual(short(p.must), [["ask", d(1_500)]]);
});

test("rules alone never lock money in a term vault", () => {
  assert.deepEqual(plan(facts({ cash: d(10_000), vaults: [termVault(1)] })).may, []);
});

test("doing what the plan says leaves nothing more to do", () => {
  let f: Facts = facts({
    cash: d(9_000), groups: { 1: { name: "Credit", maxBps: 3_500 } },
    vaults: [vault(1, { held: d(30_000), free: d(60_000) }), vault(2, { group: 1 }), vault(3, { group: 1, held: d(9_000), price: 970_000n }), termVault(4, { held: d(12_000) })],
    bills: [bill(1, 4_000, 0, { repeat: 1 }), bill(2, 6_000, 20)],
  });
  const total = totalOf(f);
  const p = plan(f);
  f = p.after;
  assert.equal(totalOf(f), total - d(4_000));
  assert.deepEqual(plan(f).must, []);
});

test("withdrawal takes from cash first, then from vaults, or says it cannot", () => {
  const f = facts({ cash: d(500), vaults: [vault(1, { held: d(1_000) }), vault(2, { held: d(2_000), reach: d(300) }), termVault(3, { held: d(5_000) })] });
  assert.deepEqual(planWithdrawal(f, d(400)), []);
  assert.deepEqual(short(planWithdrawal(f, d(1_700))!), [["pull", d(1_000)], ["pull", d(200)]]);
  assert.equal(planWithdrawal(f, d(2_000)), null);
});

test("records a new high only when it matters", () => {
  assert.equal(plan(facts({ vaults: [vault(1, { held: d(1), price: 1_000_100n })] })).checkpoint, false);
  assert.equal(plan(facts({ vaults: [vault(1, { held: d(1), price: 1_010_000n })] })).checkpoint, true);
});
