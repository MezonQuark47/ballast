import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeFunctionData, hexToString } from "viem";
import { treasuryAbi } from "./abi.ts";
import { talk, toChange, type Change, type ChatEvent, type Desk, type Turn, type Voice } from "./chat.ts";
import { draft, type Writer } from "./draft.ts";
import { plan } from "./planner.ts";
import { bill, dollars as d, facts, termVault, vault } from "./samples.ts";

const PAYEE = "0x1111111111111111111111111111111111111111";
const f = facts({ cash: d(10_000), mandate: "Payroll first.", mandateVersion: 1, vaults: [vault(1, { name: "Treasury bills" }), termVault(2, { name: "Private credit" })], bills: [bill(1, 3_000, 5, { label: "Payroll" })] });
const none: Change = { moves: [], mandate: null, limits: null, new_bills: [], cancel_bills: [], reason: "Because." };
const names = (calls: readonly `0x${string}`[]) => calls.map((data) => decodeFunctionData({ abi: treasuryAbi, data }).functionName);

test("a change becomes lines to read and calls to sign", () => {
  const r = toChange(f, {
    ...none, mandate: "Payroll first. We buy a machine in March.", cancel_bills: [1],
    limits: { reserve_percent: 30, loss_percent: 1, daily_cost_percent: 0.1, fixed_date_percent: 0, bill_days: 7 },
    new_bills: [{ label: "Office rent", to: PAYEE, usd: 900, first_due: "2027-01-05", repeat: "monthly" }],
    moves: [{ do: "deposit", vault: "v1", usd: 1_000 }],
  }, `Pay rent to ${PAYEE} please`);
  assert.deepEqual(r.problems, []);
  assert.deepEqual(names(r.owner), ["setMandate", "setLimits", "cancelBill", "addBill"]);
  const added = decodeFunctionData({ abi: treasuryAbi, data: r.owner[3] }).args as unknown as [{ to: string; amount: bigint; due: number; repeat: number; label: `0x${string}` }];
  assert.deepEqual([added[0].to, added[0].amount, added[0].due, added[0].repeat, hexToString(added[0].label, { size: 32 })], [PAYEE, d(900), Date.UTC(2027, 0, 5, 9) / 1000, 2, "Office rent"]);
  assert.deepEqual(r.lines.slice(1), [
    "Reserve: 20% to 30%", "Fixed-date vaults together: 30% to 0%", "Cancel Payroll, $3,000",
    `New bill: Office rent, $900, monthly from 2027-01-05, to ${PAYEE}`, "Put $1,000 into Treasury bills",
  ]);
});

test("an address nobody typed is refused, and so are the past and nonsense", () => {
  const add = (over: object) => toChange(f, { ...none, new_bills: [{ label: "Rent", to: PAYEE, usd: 900, first_due: "2027-01-05", repeat: "once", ...over }] }, `to ${PAYEE}`).problems[0];
  assert.equal(add({}), undefined);
  assert.match(add({ to: "0x2222222222222222222222222222222222222222" }), /typed by the person/);
  assert.match(add({ first_due: "2026-12-01" }), /future/);
  assert.match(add({ first_due: "next week" }), /future/);
  assert.match(add({ usd: -5 }), /more than zero/);
  assert.match(toChange(f, none, "").problems[0], /changes nothing/);
  assert.match(toChange(f, { ...none, cancel_bills: [9] }, "").problems[0], /no bill 9/);
  assert.match(toChange(f, { ...none, limits: { reserve_percent: 130, loss_percent: 1, daily_cost_percent: 0.1, fixed_date_percent: 0, bill_days: 7 } }, "").problems[0], /0 to 100/);
});

/** Plays back fixed answers the way the SDK streams them. */
function voice(...replies: { text?: string; calls?: [string, unknown][]; stop?: string }[]) {
  const asked: unknown[] = [];
  let n = 0;
  const v = {
    beta: { messages: { stream: (params: unknown) => {
      asked.push(structuredClone(params));
      const r = replies[n++] ?? { text: "End." };
      const content = [...(r.text ? [{ type: "text", text: r.text }] : []), ...(r.calls ?? []).map(([name, input], i) => ({ type: "tool_use", id: `t${n}_${i}`, name, input }))];
      return {
        async *[Symbol.asyncIterator]() {
          if (r.text) yield { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: r.text } };
        },
        finalMessage: async () => ({ content, stop_reason: r.stop ?? (r.calls ? "tool_use" : "end_turn") }),
      };
    } } },
  } as unknown as Voice;
  return { v, asked };
}
const desk = (over: Partial<Desk> = {}): Desk => ({ facts: f, plan: plan(f), recent: [], look: async () => [], prepare: async (x) => ({ calls: x.owner }), ...over });
const all = async (v: Voice, turns: Turn[], at = desk()) => {
  const events: ChatEvent[] = [];
  for await (const e of talk(v, turns, at)) events.push(e);
  return events;
};
const ask = (text: string): Turn[] => [{ role: "user", text }];

test("answers in text and reads the treasury first", async () => {
  const { v, asked } = voice({ text: "Payroll is covered." });
  assert.deepEqual(await all(v, [...ask("Hi"), { role: "assistant", text: "Hello." }, ...ask("Is payroll safe?")]), [{ type: "text", text: "Payroll is covered." }]);
  const { messages } = asked[0] as { messages: { content: string }[] };
  assert.equal(messages.length, 3);
  assert.equal(messages[0].content, "Hi");
  assert.match(messages[2].content, /<report>[\s\S]*Payroll[\s\S]*The person says:\nIs payroll safe\?/);
});

test("a proposal reaches the screen only after the contract agrees", async () => {
  const good: Change = { ...none, mandate: "Payroll first. No private credit.", reason: "You asked to stay out of private credit." };
  const yes = voice({ calls: [["propose", good]] }, { text: "It adds the rule." });
  const events = await all(yes.v, ask("Stay out of private credit"));
  assert.deepEqual(events.map((e) => e.type), ["step", "proposal", "text"]);
  const card = events[1].type === "proposal" ? events[1].proposal : null;
  assert.deepEqual([card!.reason, card!.lines, names(card!.calls), card!.seenBlock], [good.reason, ["New instructions: Payroll first. No private credit."], ["setMandate"], f.block]);

  const no = voice({ calls: [["propose", good]] }, { text: "That does not work." });
  const refused = await all(no.v, ask("Stay out"), desk({ prepare: async () => ({ problem: "Only the owner can do that." }) }));
  assert.deepEqual(refused.map((e) => e.type), ["step", "text"]);
  assert.match(JSON.stringify(no.asked[1]), /Only the owner can do that/);
});

test("broken input never becomes a card", async () => {
  const { v, asked } = voice({ calls: [["propose", { mandate: 5 }]] }, { calls: [["propose", { ...none }]] }, { text: "Never mind." });
  assert.deepEqual((await all(v, ask("Do something"))).map((e) => e.type), ["step", "step", "text"]);
  assert.match(JSON.stringify(asked[1]), /not complete/);
  assert.match(JSON.stringify(asked[2]), /changes nothing/);
  const cut = voice({ calls: [["propose", { ...none, mandate: "x" }]], stop: "max_tokens" });
  assert.deepEqual(await all(cut.v, ask("Go")), []);
  const declined = voice({ stop: "refusal" });
  assert.equal((await all(declined.v, ask("Go")))[0].type, "error");
});

test("a draft keeps to the limits and to what was typed", async () => {
  const answer = {
    mandate: "Rent first.", reserve_percent: 15, loss_percent: 50, fixed_date_percent: 20, bill_days: 14,
    vaults: [{ id: "v1", most_percent: 90 }, { id: "v7", most_percent: 10 }],
    bills: [{ label: "Rent", to: PAYEE, usd: 900, first_due: "2020-01-01", repeat: "monthly" }, { label: "Tax", to: "0x2222222222222222222222222222222222222222", usd: 50, first_due: "2027-02-01", repeat: "once" }],
    note: "Check the tax address.",
  };
  const writer = { beta: { messages: { create: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(answer) }] }) } } } as unknown as Writer;
  const r = await draft(writer, `Rent goes to ${PAYEE}`, f);
  assert.deepEqual([r.reserve, r.loss, r.term, r.billDays], [15, 5, 20, 14]);
  assert.deepEqual(r.caps.map((c) => c.percent), [40, 0]);
  assert.deepEqual(r.bills.map((b) => [b.to, b.date]), [[PAYEE, "2026-12-23"], ["", "2027-02-01"]]);
});
