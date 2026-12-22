import { test } from "node:test";
import assert from "node:assert/strict";
import type { ChatEvent, Desk } from "../src/lib/chat.ts";
import { plan as rules } from "../src/lib/planner.ts";
import { bill, dollars as d, facts, vault } from "../src/lib/samples.ts";
import { plan, talkWithClaudeCode, withClaudeCode, type Program } from "./claude-code.ts";
import { serveHere } from "./local.ts";

type Call = [name: string, input: unknown];
const pro = { loggedIn: true, subscriptionType: "pro" };
const usage = { input_tokens: 5, cache_creation_input_tokens: 95, cache_read_input_tokens: 50, output_tokens: 10 };

/** Plays Claude Code: makes the given calls on the tools it was handed, then runs the ending. */
const standIn = (calls: Call[], ending = "", status: object = pro): Program => [process.execPath, "--input-type=module", "-e", `
  const args = process.argv.slice(1);
  const say = (x) => console.log(JSON.stringify(x));
  if (args[0] === "auth") say(${JSON.stringify(status)});
  else {
    let prompt = "";
    for await (const part of process.stdin) prompt += part;
    const { url } = JSON.parse(args[args.indexOf("--mcp-config") + 1]).mcpServers.treasury;
    const ask = async (method, params, to = url) => {
      const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
      const answer = await fetch(to, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
      return answer.ok ? answer.text() : answer.status;
    };
    const answers = [];
    for (const [name, input] of ${JSON.stringify(calls)}) answers.push(await ask("tools/call", { name, arguments: input }));
    ${ending}
    say({ is_error: false, result: "Done.", num_turns: 3, usage: ${JSON.stringify(usage)} });
  }`, "--"];

const f = facts({
  cash: d(10_000), mandate: "Payroll first.", mandateVersion: 1,
  vaults: [vault(1, { name: "Treasury bills" })], bills: [bill(1, 3_000, 5, { label: "Payroll" })],
});
const senses = { look: async () => [], rehearse: async () => null };
const moves = [{ do: "deposit", vault: "v1", usd: 2_000 }];
const think = (program: Program, report?: (text: string) => void) => withClaudeCode(program)(f, rules(f), [], { ...senses, report });

test("the decision comes in through the tools", async () => {
  const steps: string[] = [];
  const o = await think(standIn([["check_plan", { moves }], ["decide", { moves, reason: "Payroll is covered." }]]), (text) => steps.push(text));
  assert.deepEqual(o.actions, [{ kind: "deposit", vault: f.vaults[0].address, amount: d(2_000) }]);
  assert.equal(o.reason, "Payroll is covered.");
  assert.deepEqual(o.usage, { calls: 3, input: 100, cached: 50, output: 10 });
  assert.match(steps.join(), /Works on paper/);
});

test("it sees the treasury and the three tools, and no keys", async () => {
  process.env.AGENT_KEY = process.env.ANTHROPIC_API_KEY = "not-for-claude";
  try {
    const seen = await think(standIn([["decide", { moves: [{ do: "deposit", vault: "v1", usd: 9_000 }], reason: "All in." }]], `
      const tools = await ask("tools/list", {});
      const elsewhere = await ask("tools/list", {}, new URL("/", url));
      say({ is_error: true, result: JSON.stringify({ prompt, args, answers, tools, elsewhere, env: process.env }), num_turns: 1, usage: {} });
      process.exit(1);
    `)).then(() => assert.fail("nothing was decided"), (e: Error) => JSON.parse(e.message));
    assert.match(seen.prompt, /<mandate>\nPayroll first/);
    assert.match(seen.args[seen.args.indexOf("--system-prompt") + 1], /You are the treasurer/);
    assert.equal(seen.args[seen.args.indexOf("--tools") + 1], "");
    assert.deepEqual([...seen.tools.matchAll(/"name":"(\w+)"/g)].map((m) => m[1]), ["check_plan", "look_back", "decide"]);
    assert.match(seen.answers[0], /too much for Treasury bills/);
    assert.equal(seen.elsewhere, 404);
    assert.doesNotMatch(JSON.stringify(seen.env), /not-for-claude/);
  } finally {
    delete process.env.AGENT_KEY;
    delete process.env.ANTHROPIC_API_KEY;
  }
});

test("a crash loses nothing that was decided, and decides nothing by itself", async () => {
  const o = await think(standIn([["decide", { moves, reason: "Before the crash." }]], "process.exit(1);"));
  assert.equal(o.reason, "Before the crash.");
  await assert.rejects(think(standIn([], "process.exit(1);")), /gave no answer/);
  await assert.rejects(think(standIn([])), /did not reach a decision/);
});

test("a question on the page gets steps, a card to sign and an answer", async () => {
  const desk: Desk = { facts: f, plan: rules(f), recent: [], look: async () => [], prepare: async (x) => ({ calls: x.owner }) };
  const change = { moves: [], mandate: "Payroll first. No private credit.", limits: null, new_bills: [], cancel_bills: [], reason: "You asked for it." };
  const hear = async (program: Program) => {
    const events: ChatEvent[] = [];
    const turns = [{ role: "user" as const, text: "Hi" }, { role: "assistant" as const, text: "Hello." }, { role: "user" as const, text: "No private credit" }];
    await talkWithClaudeCode(turns, desk, (e) => events.push(e), program);
    return events;
  };
  const events = await hear(standIn([["propose", change]], `say({ is_error: false, result: prompt }); process.exit(0);`));
  assert.deepEqual(events.map((e) => e.type), ["step", "proposal", "text"]);
  const words = events[2].type === "text" ? events[2].text : "";
  assert.match(words, /The person: Hi\n\nYou: Hello\.[\s\S]*<mandate>[\s\S]*The person says:\nNo private credit$/);
  // The agent has not thought about rules that move nothing, so the card carries no fingerprint.
  assert.match(events[1].type === "proposal" ? events[1].proposal.situation : "", /^0x0{64}$/);
  assert.deepEqual(await hear(standIn([], `say({ is_error: true, result: "Your limit is used up." }); process.exit(1);`)), [{ type: "error", text: "Your limit is used up." }]);
});

test("the door opens only for those who know the address, and passes things on as they come", async () => {
  const door = await serveHere(async (request) => new Response(new ReadableStream({
    async start(c) {
      c.enqueue(new TextEncoder().encode("one "));
      await new Promise((r) => setTimeout(r, 50));
      c.enqueue(new TextEncoder().encode(await request.text()));
      c.close();
    },
  })));
  try {
    const reader = (await fetch(door.url, { method: "POST", body: "two" })).body!.pipeThrough(new TextDecoderStream()).getReader();
    assert.equal((await reader.read()).value, "one ");
    assert.equal((await reader.read()).value, "two");
    assert.equal((await fetch(new URL("/guess", door.url))).status, 404);
  } finally {
    door.close();
  }
});

test("only a plan may pay", async () => {
  assert.equal(await plan(standIn([])), "pro");
  await assert.rejects(think(standIn([["decide", { moves, reason: "x" }]], "", { loggedIn: true, subscriptionType: null })), /billed by the token/);
  await assert.rejects(plan(standIn([], "", { loggedIn: false })), /not signed in/);
  await assert.rejects(plan(["no-such-program"]), /not installed/);
});
