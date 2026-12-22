// Talking with the treasurer. It answers from the chain and can put changes on the table, which only the owner can sign.
import type Anthropic from "@anthropic-ai/sdk";
import { encodeFunctionData, isAddress, zeroHash, type Address, type Hex, type PublicClient } from "viem";
import { z } from "zod";
import { treasuryAbi } from "./abi.ts";
import { brief, day, describe, say, vaultById, type Past } from "./brief.ts";
import { REPEATS, situation, type Action, type Facts, type Limits } from "./facts.ts";
import { readHistory } from "./history.ts";
import { plan, type Plan } from "./planner.ts";
import { explain } from "./refusal.ts";
import { dueDate } from "./rules.ts";
import {
  CHECK_PLAN, JOB, LOOK_BACK, MOVES, answerCheck, answerHistory, fit, object, opening, requestBase, tryMoves, type Look, type Use,
} from "./treasurer.ts";
import { actCall, readDecisions, readTreasury, toBill, toCalls, type Deployment, type NewBill } from "./treasury.ts";
import { LIMIT_WORDS } from "./words.ts";

type Beta = Anthropic.Beta.Messages.BetaMessageParam;
type Tool = Anthropic.Beta.Messages.BetaTool;
type ToolUse = Anthropic.Beta.Messages.BetaToolUseBlock;

export type Turn = { role: "user" | "assistant"; text: string };
/** Everything the owner needs to sign one decision. */
export type Proposal = { reason: string; lines: string[]; seenBlock: number; situation: Hex; calls: Hex[] };
export type ChatEvent =
  | { type: "text"; text: string }
  | { type: "step"; text: string }
  | { type: "proposal"; proposal: Proposal }
  | { type: "error"; text: string };

export type Send = (event: ChatEvent) => void;

export const CHAT_EFFORT = (process.env.CHAT_EFFORT || "low") as "low" | "medium" | "high";
const MAX_ROUNDS = 8;

export const CHAT_SYSTEM = `${JOB}

# This conversation
You are talking with somebody on the Ballast website who has this treasury open. It may be the owner or a curious visitor, and you cannot tell which.
- Answer from the report. If it does not hold the answer, say so instead of guessing.
- Keep it to two to five short sentences in the language the person writes in. Plain words and plain text: no headings, no lists, no bold.
- Name vaults by their name, never by id.
- You do not act from here. The agent visits on its own schedule. When the person wants something changed, now or in general, work it out and call propose once. It shows a card they can sign with their wallet. Nothing has happened until they sign, so never say it is done.
- When they tell you a wish for the future, such as a purchase, a new rule or something they do not want, propose a new mandate. Rewrite the whole text, keep everything they did not ask to change, and leave out names of people and anything private, because the mandate is public.
- Use only an address the person typed here. If a new bill has no address yet, ask for it.
- You may explain what these vaults do and what the mandate means for them. You do not promise yields, and you do not give advice about anything outside this treasury.
- Nobody ever needs to give you a private key or a recovery phrase. If someone starts to, stop them.`;

const Change = z.object({
  moves: z.array(z.object({ do: z.string(), vault: z.string(), usd: z.number() })),
  mandate: z.string().nullable(),
  limits: z.object({
    reserve_percent: z.number(), loss_percent: z.number(), daily_cost_percent: z.number(), fixed_date_percent: z.number(), bill_days: z.number(),
  }).nullable(),
  new_bills: z.array(z.object({ label: z.string(), to: z.string(), usd: z.number(), first_due: z.string(), repeat: z.enum(REPEATS) })),
  cancel_bills: z.array(z.number()),
  reason: z.string(),
});
export type Change = z.infer<typeof Change>;

const BILL = {
  label: { type: "string", description: "Short name, at most 32 letters" },
  usd: { type: "number", description: "Amount in dollars" },
  first_due: { type: "string", description: "First payment date, as YYYY-MM-DD" },
  repeat: { type: "string", enum: [...REPEATS] },
} as const;

const PROPOSE: Tool = {
  name: "propose", strict: true, eager_input_streaming: true,
  description: "Put a change on the table as one card for the owner to sign. Use empty lists and null for what stays as it is. Comes back with an explanation when something would not work.",
  input_schema: object({
    moves: MOVES,
    mandate: { type: ["string", "null"], description: "The complete new mandate, at most 900 characters, or null to keep it" },
    limits: {
      anyOf: [
        object({
          reserve_percent: { type: "number", description: "Share that always stays in cash" },
          loss_percent: { type: "number", description: "Fall from a vault's highest price after which it is left" },
          daily_cost_percent: { type: "number", description: "What moving money may cost in a day" },
          fixed_date_percent: { type: "number", description: "Most that fixed-date vaults may hold together" },
          bill_days: { type: "number", description: "Bills due within this many days must be covered in cash" },
        }),
        { type: "null" },
      ],
      description: "All five limits, or null to keep them",
    },
    new_bills: { type: "array", items: object({ ...BILL, to: { type: "string", description: "The 0x address that gets paid, exactly as the person typed it" } }) },
    cancel_bills: { type: "array", items: { type: "number" }, description: "Ids of bills to cancel" },
    reason: { type: "string", description: "One or two sentences on what this changes and why. Public and permanent." },
  }),
};

export const CHAT_TOOLS = [CHECK_PLAN, LOOK_BACK, PROPOSE];

const percentToBps = (n: number) => Math.round(n * 100);

export type Drafted = { lines: string[]; problems: string[]; actions: Action[]; owner: Hex[]; after: Facts };

/** Turns the model's change into lines to read and calls to sign. Addresses must have been typed by the person. */
export function toChange(f: Facts, c: Change, typed: string): Drafted {
  const lines: string[] = [];
  const problems: string[] = [];
  const owner: Hex[] = [];
  let g: Facts = { ...f, bills: [...f.bills] };
  const call = (...args: Parameters<typeof encodeFunctionData<typeof treasuryAbi>>) => owner.push(encodeFunctionData(...args));

  if (c.mandate !== null) {
    const mandate = fit(c.mandate, 1_100);
    if (!mandate) problems.push("The mandate cannot be empty.");
    else {
      call({ abi: treasuryAbi, functionName: "setMandate", args: [mandate] });
      lines.push(`New instructions: ${mandate}`);
      g = { ...g, mandate, mandateVersion: g.mandateVersion + 1 };
    }
  }
  if (c.limits) {
    const l: Limits = {
      minCashBps: percentToBps(c.limits.reserve_percent), maxLossBps: percentToBps(c.limits.loss_percent), dailyCostBps: percentToBps(c.limits.daily_cost_percent),
      maxTermBps: percentToBps(c.limits.fixed_date_percent), billDays: Math.round(c.limits.bill_days),
    };
    const { billDays, ...shares } = l;
    if (Object.values(shares).some((x) => !(x >= 0 && x <= 10_000)) || !(billDays >= 0 && billDays <= 366)) {
      problems.push("Limits are percentages from 0 to 100, and bills can be covered for at most 366 days.");
    } else {
      call({ abi: treasuryAbi, functionName: "setLimits", args: [l] });
      for (const [k, name, show] of LIMIT_WORDS) if (l[k] !== f.limits[k]) lines.push(`${name}: ${show(f.limits[k])} to ${show(l[k])}`);
      g = { ...g, limits: l };
    }
  }
  for (const id of c.cancel_bills) {
    const b = g.bills.find((x) => x.id === id);
    if (!b) {
      problems.push(`There is no bill ${id}.`);
      continue;
    }
    call({ abi: treasuryAbi, functionName: "cancelBill", args: [b.id] });
    lines.push(`Cancel ${b.label}, ${say(b.amount)}`);
    g = { ...g, bills: g.bills.filter((x) => x !== b) };
  }
  for (const b of c.new_bills) {
    const due = dueDate(b.first_due);
    if (!isAddress(b.to, { strict: false }) || !typed.toLowerCase().includes(b.to.toLowerCase())) {
      problems.push(`${b.label}: the address has to be typed by the person in this chat. Ask for it.`);
    } else if (!(b.usd > 0 && b.usd < 1e12)) problems.push(`${b.label}: the amount has to be more than zero.`);
    else if (!(due > f.now)) problems.push(`${b.label}: the first date has to be in the future, as YYYY-MM-DD.`);
    else {
      const bill: NewBill = { to: b.to, amount: BigInt(Math.round(b.usd * 1e6)), due, repeat: REPEATS.indexOf(b.repeat) as 0 | 1 | 2, label: fit(b.label, 32) };
      call({ abi: treasuryAbi, functionName: "addBill", args: [toBill(bill)] });
      lines.push(`New bill: ${bill.label}, ${say(bill.amount)}, ${b.repeat === "once" ? "once on" : `${b.repeat} from`} ${day(due).slice(0, 10)}, to ${b.to}`);
      g = { ...g, bills: [...g.bills, { ...bill, id: -1 - g.bills.length, day: new Date(due * 1000).getUTCDate() }] };
    }
  }
  if (/\S@\S/.test(`${c.mandate} ${c.reason}`)) problems.push("Both the mandate and the reason are public forever. Leave the e-mail address out.");
  const t = tryMoves(g, c.moves);
  problems.push(...t.problems);
  lines.push(...t.actions.map((a) => describe(f, a)));
  if (!lines.length && !problems.length) problems.push("This changes nothing.");
  return { lines, problems, actions: t.actions, owner, after: t.facts };
}

export type Desk = {
  facts: Facts;
  plan: Plan;
  recent: Past[];
  look: Look;
  /** Encodes the moves and tries the whole decision from the owner's address. Gives the calls, or says what went wrong. */
  prepare: (d: Drafted, reason: string) => Promise<{ calls: Hex[] } | { problem: string }>;
};

/** Reads what one answer needs, and tries proposals against the live chain in the owner's name. */
export async function openDesk(client: PublicClient, deployment: Deployment, address: Address): Promise<Desk> {
  const [facts, recent] = await Promise.all([readTreasury(client, deployment, address), readDecisions(client, address, 4)]);
  return {
    facts, recent, plan: plan(facts),
    look: (vault) => readHistory(client, deployment.usdc, facts.vaults.find((v) => v.address === vault)!),
    prepare: async (d, reason) => {
      try {
        const calls = [...d.owner, ...await toCalls(client, facts, d.actions)];
        await client.estimateContractGas({ ...actCall(facts, situation(d.after), reason, calls), account: facts.owner });
        return { calls };
      } catch (e) {
        return { problem: explain(e) };
      }
    },
  };
}

/** The conversation as the model gets it. The treasury is read anew for each answer and goes in front of the last question. */
export function conversation(turns: Turn[], { facts: f, plan: p, recent }: Desk): Turn[] {
  const report = brief(f, { notes: p.notes, recent, next: p.must });
  return turns.map((t, i) => (i === turns.length - 1 ? { ...t, text: `${opening(f, report)}\n\nThe person says:\n${t.text}` } : t));
}

/** The tools of a conversation and the checks behind them. What belongs on the screen goes out through `send`. */
export function chatTools(turns: Turn[], desk: Desk, send: Send): Use {
  const f = desk.facts;
  const typed = turns.filter((t) => t.role === "user").map((t) => t.text).join("\n");
  return async (name, raw) => {
    const input = (raw ?? {}) as Record<string, unknown>;
    if (name === "check_plan") {
      send({ type: "step", text: "Trying a plan" });
      return { text: answerCheck(f, input.moves) };
    }
    if (name === "look_back") {
      const v = vaultById(f, String(input.vault));
      if (!v) return { text: "There is no such vault.", failed: true };
      send({ type: "step", text: `Looking at the last two weeks of ${v.name}` });
      return { text: await desk.look(v.address).then((x) => answerHistory(v.name, x), () => "The history cannot be read right now.") };
    }
    if (name !== "propose") return { text: "There is no such tool.", failed: true };

    send({ type: "step", text: "Checking it against the contract" });
    const read = Change.safeParse(input);
    if (!read.success) return { text: "The input was not complete. Try again.", failed: true };
    const reason = fit(read.data.reason);
    const d = toChange(f, read.data, typed);
    const ready = d.problems.length ? { problem: d.problems.join(" ") } : reason ? await desk.prepare(d, reason) : { problem: "It needs a reason." };
    if ("problem" in ready) return { text: JSON.stringify({ shown: false, problem: ready.problem }), failed: true };
    // New rules that move nothing go out without a fingerprint, so the agent still thinks about them itself.
    const seen = d.actions.length ? situation(d.after) : zeroHash;
    send({ type: "proposal", proposal: { reason, lines: d.lines, seenBlock: f.block, situation: seen, calls: ready.calls } });
    return { text: "The card is on the screen. Only the owner can sign it, and nothing has changed yet. Say in one sentence what it does." };
  };
}

type Stream = AsyncIterable<Anthropic.Beta.Messages.BetaRawMessageStreamEvent> & { finalMessage(): Promise<Anthropic.Beta.Messages.BetaMessage> };
/** Only the part of the SDK this file uses, so tests can stand in for it. */
export type Voice = { beta: { messages: { stream(params: ReturnType<typeof requestBase> & { messages: Beta[] }): Stream } } };

/** One answer, piece by piece. The conversation so far comes from the browser, so nothing in it is trusted. */
export async function talk(voice: Voice, turns: Turn[], desk: Desk, send: Send): Promise<void> {
  const messages: Beta[] = conversation(turns, desk).map((t) => ({ role: t.role, content: t.text }));
  const tool = chatTools(turns, desk, send);
  const base = requestBase(CHAT_SYSTEM, CHAT_TOOLS.map((t) => ({ ...t, eager_input_streaming: true })));
  let failures = 0;

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const stream = voice.beta.messages.stream({ ...base, max_tokens: 6_000, output_config: { effort: CHAT_EFFORT }, messages });
    for await (const e of stream) {
      if (e.type === "content_block_delta" && e.delta.type === "text_delta") send({ type: "text", text: e.delta.text });
    }
    const reply = await stream.finalMessage();
    if (reply.stop_reason === "schema_enforcement_failed" && failures++ < 2) continue;
    if (reply.stop_reason === "refusal") return send({ type: "error", text: "The model did not want to answer that. Try to put it another way." });
    if (reply.stop_reason !== "tool_use") return;

    messages.push({ role: "assistant", content: reply.content });
    const results: Anthropic.Beta.Messages.BetaToolResultBlockParam[] = [];
    for (const call of reply.content.filter((b): b is ToolUse => b.type === "tool_use")) {
      const { text, failed = false } = await tool(call.name, call.input);
      results.push({ type: "tool_result", tool_use_id: call.id, content: text, is_error: failed });
    }
    messages.push({ role: "user", content: results });
  }
  send({ type: "error", text: "That took too many steps. Try a smaller question." });
}
