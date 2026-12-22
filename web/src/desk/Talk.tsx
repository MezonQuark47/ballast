"use client";
import { useEffect, useImperativeHandle, useRef, useState } from "react";
import { zeroAddress } from "viem";
import type { ChatEvent, Proposal, Turn } from "@/lib/chat";
import { hostedAgent } from "@/lib/deployment";
import type { Facts } from "@/lib/facts";
import { ago, longDay, short, shortName } from "@/lib/format";
import { actCall, type Decision } from "@/lib/treasury";
import { moveText } from "@/lib/words";
import { theSea } from "@/sea/stage";
import { explorer } from "@/site/Log";
import { postLines } from "./lines";
import css from "./Talk.module.css";
import type { Sign } from "./useSign";

type WakeEvent = { type: "step"; text: string } | { type: "done"; outcome: "quiet" | "sent" | "planned"; reason: string; moves: string[]; hash: string | null };
type Item = {
  id: number; you: boolean; text: string; steps: string[]; moves?: string[];
  proposal?: Proposal; signed?: boolean; hash?: string | null; rehearsal?: boolean; error?: string; busy?: boolean;
};
export type Treasurer = { look: () => void };

const IDEAS = ["Why is this much in cash?", "Could we spend $20,000 in March?", "Stay out of business loans from now on."];

/** Lets the light in the water hurry while there is work, and stop at the vault a step is about. */
const glow = (on: boolean, facts?: Facts, step = "") => {
  const at = facts?.vaults.findIndex((v) => step.includes(v.name)) ?? -1;
  theSea()?.think(on, at < 0 ? null : 3 + at);
};

const Steps = ({ list, busy }: { list: string[]; busy?: boolean }) =>
  <ol className={css.steps}>{list.map((s, n) => <li key={n} data-now={(busy && n === list.length - 1) || undefined}>{s}</li>)}</ol>;

/** The conversation with the treasurer. It starts with what the agent last wrote on chain. */
export function Talk({ facts, decisions, asleep, owner, talks, wakes, sign, busy, refresh, children, ref }: {
  facts: Facts; decisions: Decision[]; asleep: boolean; owner: boolean; talks: boolean; wakes: boolean; sign: Sign; busy: boolean; refresh: () => Promise<unknown>; children?: React.ReactNode; ref?: React.Ref<Treasurer>;
}) {
  const [items, setItems] = useState<Item[]>([]);
  const [text, setText] = useState("");
  const list = useRef<HTMLDivElement>(null), stop = useRef<AbortController | null>(null), ids = useRef(0);
  const working = items.some((i) => i.busy);
  const last = decisions.find((d) => d.byAgent);
  // The opening lines stay as they are once a conversation has begun, even when the agent decides again.
  const [first, setFirst] = useState(last);
  if (!items.length && first !== last) setFirst(last);
  const off = facts.agent === zeroAddress, ours = !off && facts.agent.toLowerCase() === hostedAgent?.toLowerCase();

  useEffect(() => () => { stop.current?.abort(); glow(false); }, []);
  useEffect(() => { list.current?.scrollTo({ top: list.current.scrollHeight, behavior: "smooth" }); }, [items]);

  /** The agent calls vaults by their full names, this page by the short ones. */
  const plain = (s: string) => facts.vaults.reduce((t, v) => t.replaceAll(v.name, shortName(v.name)), s);
  const change = (id: number, f: (i: Item) => Partial<Item>) => setItems((all) => all.map((i) => (i.id === id ? { ...i, ...f(i) } : i)));

  /** Opens an answer, feeds it events and closes it, whatever happens on the way. */
  const answer = async <T extends { type: string }>(url: string, body: unknown, asked: Item[], take: (id: number, e: T) => void) => {
    const id = ++ids.current;
    setItems((all) => [...all, ...asked, { id, you: false, text: "", steps: [], busy: true }]);
    stop.current = new AbortController();
    glow(true);
    try {
      for await (const e of postLines<T>(url, body, stop.current.signal)) {
        if (e.type === "error") change(id, () => ({ error: (e as { text: string }).text }));
        else if (e.type === "step") {
          const step = (e as unknown as { text: string }).text;
          glow(true, facts, step);
          change(id, (i) => ({ steps: [...i.steps, step] }));
        } else take(id, e as T);
      }
    } catch {
      if (!stop.current.signal.aborted) change(id, () => ({ error: "The connection was lost. Try again." }));
    }
    glow(false);
    change(id, () => ({ busy: false }));
  };

  const ask = (question: string) => {
    const words = question.trim();
    if (!words || working || asleep) return;
    setText("");
    const said: Item = { id: ++ids.current, you: true, text: words, steps: [] };
    const turns: Turn[] = [...items, said].filter((i) => i.text).slice(-19).map((i) => ({ role: i.you ? "user" : "assistant", text: i.text.slice(0, 3_000) }));
    while (turns[0].role !== "user") turns.shift();
    void answer<ChatEvent>("/api/ask", { treasury: facts.address, turns }, [said], (id, e) => {
      if (e.type === "text") change(id, (i) => ({ text: i.text + e.text }));
      if (e.type === "proposal") change(id, () => ({ proposal: e.proposal }));
    });
  };

  const wake = () => answer<WakeEvent>("/api/wake", { treasury: facts.address }, [], (id, e) => {
    if (e.type !== "done") return;
    change(id, (i) => ({ text: e.outcome === "quiet" ? "Nothing has to move right now." : e.reason, moves: e.moves, steps: i.steps.filter((s) => !e.moves.includes(s)), hash: e.hash, rehearsal: e.outcome === "planned" }));
    if (e.outcome === "sent") void refresh();
  });
  const look = () => { if (wakes && !working) void wake(); };
  useImperativeHandle(ref, () => ({ look }));

  const approve = async (i: Item) => {
    const p = i.proposal!;
    if (!await sign("Signed. It is on chain now.", () => actCall({ address: facts.address, block: p.seenBlock }, p.situation, p.reason, p.calls))) return;
    change(i.id, () => ({ signed: true }));
    look();
  };

  return (
    <div className={css.talk}>
      <header>
        <i className={css.lamp} data-on={(!off && !asleep) || undefined} />
        <div>
          <h2>The treasurer</h2>
          <p>{asleep ? "Waiting for the testnet." : off ? "Off duty. The owner makes every move." : ours ? (last ? `On duty. Last decided ${ago(facts.now - last.time).toLowerCase()}.` : "On duty. Has not decided anything here yet.") : `The owner's own agent works here, ${short(facts.agent)}.`}</p>
        </div>
        {wakes && <button className="link" disabled={working} onClick={wake}>Look now</button>}
      </header>

      <div ref={list} className={css.list} data-lenis-prevent="" aria-live="polite">
        {children}
        {first && (
          <article className={css.it}>
            <small>{longDay(first.time)}, on chain{first.hash && <>. <a className="link" href={`${explorer}/tx/${first.hash}`}>See it</a></>}</small>
            <p>{first.reason ?? "The reason could not be read just now."}</p>
            <ul className={css.moves}>{first.moves.map((m, i) => <li key={i}>{moveText(m, facts)}</li>)}</ul>
          </article>
        )}
        {items.map((i) => (i.you ? <p key={i.id} className={css.you}>{i.text}</p> : (
          <article key={i.id} className={css.it}>
            {i.busy && <Steps list={i.steps.map(plain)} busy />}
            {i.text && <p>{plain(i.text)}</p>}
            {i.moves && i.moves.length > 0 && <ul className={css.moves}>{i.moves.map((m) => <li key={m}>{plain(m)}</li>)}</ul>}
            {!i.busy && i.steps.length > 0 && <details className={css.trace}><summary>What it looked at</summary><Steps list={i.steps.map(plain)} /></details>}
            {i.busy && !i.text && !i.steps.length && <p className={css.reading}>Reading the treasury</p>}
            {i.hash && <small><a className="link" href={`${explorer}/tx/${i.hash}`}>See the transaction</a></small>}
            {i.rehearsal && <small>A rehearsal. Nothing was sent.</small>}
            {i.error && <p className={css.error}>{i.error}</p>}
            {i.proposal && (
              <div className={css.card}>
                <p>{i.proposal.reason}</p>
                <ul>{i.proposal.lines.map((l) => <li key={l}>{plain(l)}</li>)}</ul>
                {i.signed ? <b>Signed</b> : owner ? <button className="btn small" disabled={busy} onClick={() => approve(i)}>Sign it</button> : <small>Only the owner&apos;s wallet can sign this.</small>}
              </div>
            )}
          </article>
        )))}
      </div>

      {talks && !asleep && !items.some((i) => i.you) && <ul className={css.ideas}>{IDEAS.map((q) => <li key={q}><button className="link" disabled={working} onClick={() => ask(q)}>{q}</button></li>)}</ul>}
      {talks && <form className={css.ask} onSubmit={(e) => { e.preventDefault(); ask(text); }}>
        <textarea rows={2} maxLength={3_000} value={text} placeholder="Ask, or say what has changed" aria-label="Write to the treasurer" onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); ask(text); } }} />
        <button className="btn small" disabled={asleep || working || !text.trim()}>Send</button>
      </form>}
    </div>
  );
}
