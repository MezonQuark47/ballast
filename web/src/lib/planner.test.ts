import { test } from "node:test";
import assert from "node:assert/strict";
import { plan, planWithdrawal, type VaultInput } from "./planner.ts";

const u = (n: number) => BigInt(n) * 1_000_000n;
const vault = (id: number, over: Partial<VaultInput> = {}): VaultInput => ({
  ok: true,
  reach: over.free ?? u(1_000_000),
  steps: [],
  address: `0x${String(id).padStart(40, "0")}`,
  name: `V${id}`,
  maxBps: 4_000,
  held: 0n,
  free: u(1_000_000),
  totalAssets: u(5_000_000),
  price: 1_000_000n,
  peakPrice: 1_000_000n,
  ...over,
});
const base = { minCashBps: 2_000, maxLossBps: 100 };

test("spreads spare cash inside caps and keeps the reserve", () => {
  const p = plan({ ...base, cash: u(10_000), vaults: [vault(1), vault(2)] });
  assert.deepEqual(p.actions.map((a) => [a.kind, a.amount]), [["deposit", u(3_999) - 1n], ["deposit", u(3_999) - 1n]]);
  const out = p.actions.reduce((s, a) => s + a.amount, 0n);
  assert.ok(u(10_000) - out >= u(2_000));
});

test("pulls out when the share price breaks the loss limit", () => {
  const p = plan({ ...base, cash: u(6_000), vaults: [vault(1, { held: u(4_000), price: 980_000n })] });
  assert.deepEqual(p.actions.map((a) => [a.kind, a.amount]), [["pull", u(4_000)]]);
});

test("shrinks a position that has become hard to exit", () => {
  const p = plan({ ...base, cash: u(6_000), vaults: [vault(1, { held: u(4_000), free: u(8_000) })] });
  assert.deepEqual(p.actions.map((a) => [a.kind, a.amount]), [["pull", 2_666_666_667n]]);
});

test("pulls only what is free and says so", () => {
  const p = plan({ ...base, cash: u(6_000), vaults: [vault(1, { held: u(4_000), free: u(500) })] });
  assert.equal(p.actions[0].amount, u(500));
  assert.equal(p.notes.length, 1);
});

test("no new money for a vault with almost no free cash", () => {
  const p = plan({ ...base, cash: u(10_000), vaults: [vault(1, { free: u(200_000) })] });
  assert.equal(p.actions.length, 0);
  assert.match(p.notes[0].text, /5%/);
});

test("refills the reserve before depositing", () => {
  const p = plan({ ...base, cash: u(1_000), vaults: [vault(1, { held: u(3_000) }), vault(2, { held: u(3_000) }), vault(3, { held: u(3_000) })] });
  assert.deepEqual(p.actions.map((a) => [a.kind, a.amount]), [["pull", u(1_000)]]);
});

test("merges two reasons to pull into one move, within free cash", () => {
  const p = plan({ ...base, minCashBps: 9_000, cash: 0n, vaults: [vault(1, { held: u(5_000), free: u(4_500), maxBps: 5_000 })] });
  assert.deepEqual(p.actions.map((a) => [a.kind, a.amount]), [["pull", u(4_500)]]);
});

test("interest earned since the last move does not trigger a new one", () => {
  const p = plan({ ...base, cash: u(80_000), vaults: [vault(1, { held: u(160_100) }), vault(2, { held: u(160_100) })] });
  assert.equal(p.actions.length, 0);
});

test("a balanced treasury stays put", () => {
  const p = plan({ ...base, cash: u(2_000), vaults: [vault(1, { held: u(4_000) }), vault(2, { held: u(4_000) })] });
  assert.equal(p.actions.length, 0);
});

test("one trip is enough: after the pull the position fits the cash that is left", () => {
  const p = plan({ ...base, cash: u(6_000), vaults: [vault(1, { held: u(4_000), free: u(8_000) })] });
  const [left, free] = [u(4_000) - p.actions[0].amount, u(8_000) - p.actions[0].amount];
  assert.ok(left * 4n <= free + 4n);
});

test("forces cash out of other markets when a normal withdrawal is too small", () => {
  const steps = [{ adapter: "0x01" as const, data: "0x" as const, assets: u(3_000) }, { adapter: "0x02" as const, data: "0x" as const, assets: u(500) }];
  const p = plan({ ...base, cash: u(6_000), vaults: [vault(1, { held: u(4_000), price: 900_000n, free: u(800), reach: u(4_300), steps })] });
  assert.equal(p.actions[0].amount, u(4_000));
  assert.deepEqual(p.actions[0].steps.map((s) => s.assets), [u(3_000), u(200)]);
});

test("a vault without a price is left alone and does not stop the rest", () => {
  const p = plan({ ...base, cash: u(10_000), vaults: [vault(1, { ok: false, held: 0n, price: 0n }), vault(2)] });
  assert.deepEqual(p.actions.map((a) => [a.kind, a.name]), [["deposit", "V2"]]);
  assert.match(p.notes[0].text, /price/);
});

test("asks for a checkpoint once a price has clearly risen", () => {
  const at = (price: bigint) => plan({ ...base, cash: u(6_000), vaults: [vault(1, { held: u(4_000), price })] }).checkpoint;
  assert.equal(at(1_002_000n), false);
  assert.equal(at(1_003_000n), true);
});

test("a withdrawal pulls only what cash does not cover, and says no when it cannot be met", () => {
  const t = { cash: u(1_000), vaults: [vault(1, { held: u(4_000), free: u(100) }), vault(2, { held: u(3_000) })] };
  const amounts = (n: number) => planWithdrawal(t, u(n))?.map((a) => a.amount) ?? null;
  assert.deepEqual(amounts(900), []);
  assert.deepEqual(amounts(2_000), [u(1_000)]);
  assert.deepEqual(amounts(4_100), [u(3_000), u(100)]);
  assert.equal(amounts(4_101), null);
});
