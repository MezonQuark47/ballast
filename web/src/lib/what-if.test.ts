import assert from "node:assert/strict";
import { test } from "node:test";
import { example } from "./example.ts";
import { apply, cashFloor, totalOf } from "./facts.ts";
import { discValue, discs, holds } from "./holds.ts";
import { EVENTS, whatIf, type Event } from "./what-if.ts";
import { NOW, dollars } from "./samples.ts";

test("the example company starts invested, inside its limits and out of consumer loans", () => {
  const f = example(NOW);
  assert.equal(totalOf(f), dollars(60_000));
  assert.ok(f.cash >= cashFloor(f).total);
  assert.equal(f.vaults[2].held, 0n);
  assert.ok(f.vaults[0].held > 0n && f.vaults[1].held > 0n && f.vaults[3].held > 0n);
});

test("stacks add up to the treasury and hang deeper the longer the money is away", () => {
  const f = example(NOW), h = holds(f);
  assert.equal(h.length, 7);
  assert.equal(h.reduce((s, x) => s + x.amount, 0n), totalOf(f));
  assert.ok(h[0].depth < h[3].depth && h[4].depth < h[6].depth);
  const value = discValue(h);
  assert.equal(value, 1_000);
  const count = discs(h, value).reduce((s, d) => s + d.count, 0);
  assert.ok(count >= 56 && count <= 64, String(count));
});

test("each event gets an answer that works on the state it hit", () => {
  for (const e of Object.keys(EVENTS) as Event[]) {
    const f = example(NOW), t = whatIf(f, e)!;
    assert.ok(t.steps.length > 0, e);
    assert.deepEqual(apply(t.hit, t.steps).problems, [], e);
    assert.ok(t.after.cash >= cashFloor(t.after).reserve, `${e} leaves the reserve`);
  }
});

test("payday pays the payroll, a dry vault and a loss are left", () => {
  const f = example(NOW);
  assert.ok(whatIf(f, "payday")!.steps.some((s) => s.kind === "pay"));
  const dry = whatIf(f, "dry")!, loss = whatIf(f, "loss")!;
  assert.ok(dry.after.vaults[0].held < f.vaults[0].held / 4n);
  assert.equal(loss.after.vaults[1].held, 0n);
});

test("events can follow each other for a long time without breaking a limit", () => {
  let f = example(NOW);
  const order: Event[] = ["payday", "income", "dry", "loss", "payday", "income", "dry", "loss", "payday", "payday", "income"];
  for (const e of order) {
    const t = whatIf(f, e);
    if (!t) continue;
    assert.deepEqual(apply(t.hit, t.steps).problems, []);
    f = t.after;
  }
  assert.ok(f.cash > 0n);
});
