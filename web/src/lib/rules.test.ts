import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeFunctionData, getAddress } from "viem";
import { treasuryAbi } from "./abi.ts";
import { example } from "./example.ts";
import { DAY } from "./facts.ts";
import { blank, change, dueDate, rulesOf, toUnits } from "./rules.ts";
import { openArgs, type Deployment } from "./treasury.ts";

const now = Date.UTC(2026, 11, 24, 12) / 1000;
const f = example(now);
const names = (calls: `0x${string}`[]) => calls.map((data) => decodeFunctionData({ abi: treasuryAbi, data }));
const TO = "0x00000000000000000000000000000000000000aa";

test("rules that were not touched change nothing", () => {
  const c = change(f, rulesOf(f));
  assert.deepEqual([c.problems, c.lines, c.calls], [[], [], []]);
  assert.deepEqual(c.after.limits, f.limits);
});

test("one signature carries every kind of change", () => {
  const r = rulesOf(f);
  r.mandate = "Keep it simple.";
  r.limits = { ...r.limits, minCashBps: "12,5", billDays: "30" };
  r.caps = { ...r.caps, [f.vaults[0].address]: "30" };
  r.groups = { 1: "35" };
  r.dropped = [f.bills[1].id];
  r.added = [{ label: "Oven", to: TO, usd: "$2,500.50", date: "2027-02-01", repeat: 0 }];
  const c = change(f, r);
  assert.deepEqual(c.problems, []);
  const calls = names(c.calls);
  assert.deepEqual(calls.map((x) => x.functionName), ["setMandate", "setLimits", "setVault", "setGroupCap", "cancelBill", "addBill"]);
  assert.equal(c.after.limits.minCashBps, 1_250);
  assert.equal(c.after.vaults[0].maxBps, 3_000);
  assert.equal(c.after.groups[1].maxBps, 3_500);
  assert.equal(c.lines.length, 7);
  const bill = calls[5].args![0] as { amount: bigint; due: number; repeat: number };
  assert.equal(bill.amount, 2_500_500_000n);
  assert.equal(bill.due, dueDate("2027-02-01"));
  assert.ok(c.after.bills.some((b) => b.label === "Oven") && !c.after.bills.some((b) => b.id === f.bills[1].id));
  assert.equal(f.vaults[0].maxBps, 4_000, "the treasury shown stays as it was");
});

test("it says what is wrong with an input", () => {
  const r = rulesOf(f);
  r.mandate = " ";
  r.limits = { ...r.limits, maxLossBps: "101", billDays: "2.5" };
  r.caps = { ...r.caps, [f.vaults[1].address]: "" };
  r.added = [{ label: "", to: "me", usd: "0", date: "2026-12-01", repeat: 1 }];
  const c = change(f, r);
  assert.equal(c.problems.length, 8);
  assert.deepEqual(c.calls, []);
});

test("a bill still missing its address already counts in the preview", () => {
  const r = rulesOf(f);
  r.added = [{ label: "Wages", to: "", usd: "3000", date: "2027-01-15", repeat: 2 }];
  const c = change(f, r);
  assert.equal(c.after.bills.at(-1)!.amount, 3_000_000_000n);
  assert.equal(c.problems.length, 1);
  assert.equal(c.terms.bills.length, 0);
});

test("dollars are read the way people type them", () => {
  assert.deepEqual(["1,234.5", "1234,5", "$ 10,000", "0.01"].map(toUnits), [1_234_500_000n, 1_234_500_000n, 10_000_000_000n, 10_000n]);
  assert.deepEqual(["", "0", "-5", "1.2345678", "ten"].map(toUnits), [null, null, null, null, null]);
});

test("a blank treasury has the vaults on offer and nothing in them", () => {
  const d = { vaults: f.vaults.map((v) => ({ address: v.address, name: v.name, maxBps: 1_000, group: 1 })), groups: [{ name: "Loans", maxBps: 2_000 }] } as unknown as Deployment;
  const b = blank(f, d, 10_000_000_000n);
  assert.equal(b.vaults.reduce((s, v) => s + v.held, 0n), 0n);
  const t = change(b, { ...rulesOf(b), mandate: "Safe, please." }).terms;
  assert.deepEqual([t.groupCaps, t.caps[f.vaults[0].address], t.mandate, t.bills], [[2_000], 1_000, "Safe, please.", []]);
  assert.ok(b.now - now < DAY);
});

test("a treasury opens with the caps from the form, whichever way its vaults are spelled", () => {
  const spelled = f.vaults.map((_, i) => getAddress(`0x${`abcdef${i}`.padStart(40, "0")}`));
  const vaults = f.vaults.map((v, i) => ({ address: spelled[i].toLowerCase(), name: v.name, maxBps: 5_000, group: 0 }));
  const d = { vaults, groups: [] } as unknown as Deployment;
  const offered = { ...f, vaults: f.vaults.map((v, i) => ({ ...v, address: spelled[i] })) };
  const b = blank(offered, d, 0n);
  const r = { ...rulesOf(b), mandate: "Safe, please." };
  r.caps = Object.fromEntries(b.vaults.map((v, i) => [v.address, String(10 * i)]));
  const [setup] = openArgs(d, TO, change(b, r).terms);
  assert.deepEqual(setup.vaults.map((v) => v.maxBps), b.vaults.map((_, i) => 1_000 * i));
  assert.throws(() => openArgs(d, TO, { ...change(b, r).terms, caps: {} }), /No cap was given/);
});
