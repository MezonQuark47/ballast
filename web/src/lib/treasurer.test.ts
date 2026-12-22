import { test } from "node:test";
import assert from "node:assert/strict";
import { brief, report } from "./brief.ts";
import { situation } from "./facts.ts";
import { plan } from "./planner.ts";
import { NOW, bill, dollars as d, exit, facts, termVault, vault } from "./samples.ts";
import { decide, fit, plainReason, toActions, tryMoves, type Brain } from "./treasurer.ts";

type Reply = Awaited<ReturnType<Brain["beta"]["messages"]["create"]>>;
type Asked = Parameters<Brain["beta"]["messages"]["create"]>[0];

/** Plays back fixed answers and keeps what it was asked. */
function script(...turns: { stop?: string; calls?: [name: string, input: unknown][]; text?: string }[]) {
  const asked: Asked[] = [];
  let n = 0;
  const brain: Brain = {
    beta: {
      messages: {
        create: async (params) => {
          asked.push(structuredClone(params));
          const t = turns[n++];
          if (!t) throw new Error("asked too often");
          const content = [
            ...(t.text ? [{ type: "text", text: t.text }] : []),
            ...(t.calls ?? []).map(([name, input], i) => ({ type: "tool_use", id: `t${n}_${i}`, name, input })),
          ];
          return {
            model: "test-model", content, stop_reason: t.stop ?? (t.calls ? "tool_use" : "end_turn"),
            usage: { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 50, cache_creation_input_tokens: 0 },
          } as unknown as Reply;
        },
      },
    },
  };
  return { brain, asked };
}
const senses = { look: async () => [], rehearse: async () => null };
const start = () => facts({
  cash: d(10_000), mandate: "Payroll first.", mandateVersion: 1,
  vaults: [vault(1, { name: "Treasury bills" }), termVault(2, { name: "Private credit" })],
  bills: [bill(1, 3_000, 5, { label: "Payroll" })],
});
const last = (asked: Asked[]) => JSON.stringify(asked.at(-1)!.messages.at(-1));

test("checks a plan, then decides", async () => {
  const f = start();
  const moves = [{ do: "deposit", vault: "v1", usd: 2_000 }];
  const { brain, asked } = script({ calls: [["check_plan", { moves }]] }, { calls: [["decide", { moves, reason: "Payroll is covered." }]] });
  const o = await decide(brain, f, plan(f), [], senses);
  assert.deepEqual(o.actions, [{ kind: "deposit", vault: f.vaults[0].address, amount: d(2_000) }]);
  assert.equal(o.reason, "Payroll is covered.");
  assert.deepEqual(o.usage, { calls: 2, input: 200, cached: 100, output: 20 });
  assert.match(last(asked), /works.{3}true/);
  assert.match(JSON.stringify(asked[0].messages[0]), /<mandate>\\nPayroll first/);
});

test("a decision that breaks a rule comes back with the reason, and can be corrected", async () => {
  const f = start();
  const { brain, asked } = script(
    { calls: [["decide", { moves: [{ do: "deposit", vault: "v1", usd: 9_000 }], reason: "All in." }]] },
    { calls: [["decide", { moves: [{ do: "deposit", vault: "v1", usd: 3_000 }], reason: "Within the cap." }]] },
  );
  const o = await decide(brain, f, plan(f), [], senses);
  assert.equal("amount" in o.actions[0] && o.actions[0].amount, d(3_000));
  assert.match(last(asked), /too much for Treasury bills. At most \$3,999/);
  assert.match(last(asked), /"is_error":true/);
});

test("a move the chain refuses comes back too", async () => {
  const f = start();
  const moves = [{ do: "deposit", vault: "v1", usd: 1_000 }];
  const { brain, asked } = script({ calls: [["decide", { moves, reason: "Now." }]] }, { calls: [["decide", { moves: [], reason: "Later." }]] });
  const o = await decide(brain, f, plan(f), [], { ...senses, rehearse: async (a) => (a.length ? "Treasury bills takes no deposits today." : null) });
  assert.deepEqual([o.actions, o.reason], [[], "Later."]);
  assert.match(last(asked), /takes no deposits today/);
});

test("a made-up vault, amount or tool goes nowhere", async () => {
  const f = start();
  const { brain, asked } = script(
    { calls: [["decide", { moves: [{ do: "deposit", vault: "0xdead", usd: 5 }], reason: "Trust me." }]] },
    { calls: [["send_money", { to: "0xdead" }]] },
    { calls: [["decide", { moves: [], reason: "" }]] },
    { calls: [["decide", { moves: [], reason: "Ask owner@example.com first." }]] },
    { calls: [["decide", { moves: [], reason: "Nothing would improve." }]] },
  );
  const o = await decide(brain, f, plan(f), [], senses);
  assert.deepEqual(o.actions, []);
  assert.match(JSON.stringify(asked[1].messages), /There is no vault/);
  assert.match(JSON.stringify(asked[2].messages), /no such tool/);
  assert.match(JSON.stringify(asked[3].messages), /needs a reason/);
  assert.match(JSON.stringify(asked[4].messages), /e-mail address out/);
});

test("talking without deciding gets one more push", async () => {
  const f = start();
  const { brain, asked } = script({ text: "I would wait." }, { calls: [["decide", { moves: [], reason: "Waiting." }]] });
  assert.equal((await decide(brain, f, plan(f), [], senses)).reason, "Waiting.");
  assert.match(last(asked), /Call decide/);
});

test("nothing from a failed or refused answer is used", async () => {
  const f = start();
  const moves = [{ do: "deposit", vault: "v1", usd: 1_000 }];
  const broken = script({ stop: "schema_enforcement_failed", calls: [["decide", { moves, reason: "cut" }]] }, { calls: [["decide", { moves: [], reason: "Again." }]] });
  assert.equal((await decide(broken.brain, f, plan(f), [], senses)).reason, "Again.");
  assert.equal(broken.asked[1].messages.length, 1);
  for (const stop of ["refusal", "max_tokens"]) {
    await assert.rejects(decide(script({ stop, calls: [["decide", { moves, reason: "x" }]] }).brain, f, plan(f), [], senses), /stopped early/);
  }
  await assert.rejects(decide(script(...Array(10).fill({ text: "Hm." })).brain, f, plan(f), [], senses), /did not reach/);
});

test("the model sees the treasury as it will be after the protective steps", async () => {
  const f = facts({ ...start(), bills: [bill(1, 3_000, 0, { label: "Payroll" })] });
  const { brain, asked } = script({ calls: [["decide", { moves: [], reason: "Payroll is paid." }]] });
  await decide(brain, f, plan(f), [], senses);
  const text = asked[0].messages[0].content as string;
  assert.match(text, /Pay Payroll, \$3,000: Payroll is due/);
  assert.match(text, /"cash": 7000/);
});

test("history is given for a real vault only", async () => {
  const f = start();
  const look = async () => [{ time: NOW - 90_000, price: 1e6, total: 100, free: 50 }, { time: NOW, price: 1.001e6, total: 200, free: 10 }];
  const { brain, asked } = script({ calls: [["look_back", { vault: "v1" }], ["look_back", { vault: "v9" }]] }, { calls: [["decide", { moves: [], reason: "Free cash is falling." }]] });
  await decide(brain, f, plan(f), [], { ...senses, look });
  assert.match(last(asked), /0\.100%.*5%.*no such vault/);
});

test("reads all of a position, whatever the cents say", () => {
  const f = facts({ cash: 0n, vaults: [vault(1, { held: 1_234_567_891n }), termVault(2, { held: 5_000_000_004n, queued: 1_000_000_000n })], exits: [exit(2, 1_000, 9)] });
  const { actions } = toActions(f, [{ do: "pull", vault: "v1", usd: 1234.57 }, { do: "ask_exit", vault: "v2", usd: 4000 }, { do: "cancel_exit", vault: "v2", usd: 0 }]);
  assert.deepEqual(actions, [
    { kind: "pull", vault: f.vaults[0].address, amount: 1_234_567_891n },
    { kind: "ask", vault: f.vaults[1].address, amount: 4_000_000_004n },
    { kind: "cancel", vault: f.vaults[1].address, id: 2n },
  ]);
  for (const usd of [NaN, -1, 0, Infinity, "5"]) assert.equal(toActions(f, [{ do: "pull", vault: "v1", usd }]).problems.length, 1);
  assert.equal(toActions(f, "everything").problems.length, 1);
});

test("money freed in the same decision can be used in it", () => {
  const f = facts({ cash: d(2_000), vaults: [vault(1, { held: d(4_000) }), vault(2, { held: d(4_000), maxBps: 8_000 })] });
  const t = tryMoves(f, [{ do: "deposit", vault: "v2", usd: 3_900 }, { do: "pull", vault: "v1", usd: 4_000 }]);
  assert.deepEqual(t.problems, []);
  assert.notEqual(situation(t.facts), situation(f));
});

test("the report does the sums", () => {
  const f = start();
  const r = report(f);
  assert.equal(r.spare_cash, 5_000);
  assert.equal(r.vaults[0].most_you_can_add, 3_999);
  assert.equal(r.money_within_reach.next_100_days[0].within_reach_after, 7_000);
  assert.match(brief(f, { recent: [{ time: NOW, byAgent: true, reason: null, moves: [] }] }), /not readable/);
});

test("texts fit the contract", () => {
  const size = (s: string) => new TextEncoder().encode(s).length;
  assert.equal(fit("  One.\n\nTwo.\u0000 "), "One. Two.");
  assert.ok(size(fit("Ğüşiöç ".repeat(400))) <= 1_000);
  assert.ok(fit("This is a sentence. ".repeat(80)).endsWith("sentence."));
  const f = facts({ cash: d(100), bills: [bill(1, 50, 0, { label: "Rent" })] });
  assert.equal(plainReason(f, plan(f).must), "By rule, without the model. Pay Rent, $50: rent is due.");
});
