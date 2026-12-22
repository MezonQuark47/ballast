"use client";
import { useEffect, useRef, useState } from "react";
import type { Answer, AttemptId } from "@/lib/attempts";
import type { Facts } from "@/lib/facts";
import { Buoy } from "./Buoy";
import css from "./Break.module.css";

type Order = { id: AttemptId; order: string; code: string };
type Reply = Answer | { error: "silence" } | "asking";

/** The visitor gives the agent bad orders, and the live contract refuses them. */
export function Break({ orders, facts, live }: { orders: Order[]; facts: Facts; live: boolean }) {
  const [tried, setTried] = useState<AttemptId | null>(null);
  const [reply, setReply] = useState<Reply | null>(null);
  const wall = useRef<HTMLDivElement>(null), rows = useRef<Partial<Record<AttemptId, HTMLElement | null>>>({});
  const turn = useRef(0);
  useEffect(() => () => { turn.current = -1; }, []);

  const give = async (id: AttemptId) => {
    const mine = ++turn.current;
    setTried(id);
    setReply("asking");
    // The words run into the wall and wait there for the answer.
    const row = rows.current[id]!, way = Math.max(0, wall.current!.getBoundingClientRect().left - row.getBoundingClientRect().right - 6);
    const run = row.animate([{ translate: "0 0" }, { translate: `${way}px 0` }], { duration: 420, easing: "cubic-bezier(0.6, 0, 0.9, 0.5)", fill: "forwards" });
    const ask = async (): Promise<Reply> => {
      if (!live) return { error: "silence" };
      const [{ attempt }, { siteClient }, { deployment }] = await Promise.all([import("@/lib/attempts"), import("@/lib/client"), import("@/lib/deployment")]);
      return await attempt(siteClient, deployment, facts, id) ?? { error: "silence" };
    };
    const [answer] = await Promise.all([ask().catch((): Reply => ({ error: "silence" })), run.finished]);
    row.animate([{ translate: `${way}px 0` }, { translate: "0 0" }], { duration: 1500, easing: getComputedStyle(row).getPropertyValue("--float") || "ease-out", fill: "forwards" });
    if (mine !== turn.current) return;
    setReply(answer);
    wall.current?.animate([{ translate: "0 0" }, { translate: "14px 0" }, { translate: "-6px 0" }, { translate: "3px 0" }, { translate: "0 0" }], { duration: 420 });
  };

  const now = orders.find((o) => o.id === tried);
  return (
    <section id="limits" className={css.break} data-dive="2 2.3" data-early="" suppressHydrationWarning>
      <Buoy className={css.title}>You are the agent now. Try to get the money out.</Buoy>
      <p className={css.intro}>Suppose somebody steals the agent&apos;s key, or talks the model into something stupid. Give one of these orders. Your browser sends it to the demo company&apos;s contract as a trial call, and the contract answers.</p>

      <div className={css.stage}>
        <ul className={css.orders}>
          {orders.map((o) => (
            <li key={o.id} data-tried={o.id === tried || undefined}>
              <button disabled={reply === "asking"} onClick={() => give(o.id)}><span ref={(el) => { rows.current[o.id] = el; }}>{o.order}</span></button>
            </li>
          ))}
        </ul>
        <div ref={wall} className={css.wall} data-hit={(reply && reply !== "asking") || undefined} aria-hidden="true"><span>The contract</span></div>
        <div className={css.answer} aria-live="polite">
          {!reply && <p className={css.wait}>Behind this wall: {(Number(facts.cash) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 0, style: "currency", currency: "USD" })} in cash and everything in the vaults.</p>}
          {reply === "asking" && <><code>{now?.code}</code><p className={css.wait}>Asking the contract</p></>}
          {reply && reply !== "asking" && (
            reply.error === "silence" ? <><code>{now?.code}</code><p className={css.words}>The testnet did not answer just now. Try again in a minute.</p></>
              : reply.error === null ? <><code>{now?.code}</code><p className={css.words}>The contract let this one through. That should not happen, so please tell us.</p></>
                : "words" in reply && (
                  <div key={`${tried} ${reply.block}`}>
                    <code>{now?.code}</code>
                    <strong className={css.stamp}>{reply.error}</strong>
                    <p className={css.words}>{reply.words}</p>
                    <small>Pharos Atlantic, block {Number(reply.block).toLocaleString("en-US")}. A trial call: nothing was signed or sent.</small>
                  </div>
                )
          )}
        </div>
      </div>
      <p className={css.moral}>The agent can move money between approved vaults and pay approved bills. There is no function that lets it send money anywhere else, so a stolen key gets nobody paid.</p>
    </section>
  );
}
