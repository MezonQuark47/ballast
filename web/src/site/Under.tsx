"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { totalOf, type Facts } from "@/lib/facts";
import { whole } from "@/lib/format";
import { discValue, holds } from "@/lib/holds";
import { EVENTS, tell, whatIf, type Event } from "@/lib/what-if";
import { Buoy } from "./Buoy";
import { Stacks } from "./Stacks";
import css from "./Under.module.css";

type Story = { what: string; did: { did: string; why: string }[]; busy: boolean };
/** What hangs under the letters: the treasury, sorted by how fast its money comes back. */
export function Under({ facts, live }: { facts: Facts; live: boolean }) {
  const [now, setNow] = useState(facts);
  const [story, setStory] = useState<Story | null>(null);
  const value = useMemo(() => discValue(holds(facts)), [facts]);
  const timers = useRef<number[]>([]);

  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const happen = (event: Event) => {
    const t = whatIf(now, event);
    if (!t) return setStory({ what: "That cannot happen any more. Start over to try again.", did: [], busy: false });
    const lines = t.steps.map((s) => tell(t.hit, s));
    setStory({ what: t.what, did: [], busy: true });
    setNow(t.hit);
    const later = (f: () => void, ms: number) => timers.current.push(window.setTimeout(f, ms));
    later(() => setNow(t.after), 1_700);
    lines.forEach((_, i) => later(() => setStory({ what: t.what, did: lines.slice(0, i + 1), busy: i < lines.length - 1 }), 1_700 + i * 600));
    if (!lines.length) later(() => setStory({ what: t.what, did: [], busy: false }), 1_700);
  };

  return (
    <section id="weights" className={css.under} data-dive="1 1.06" suppressHydrationWarning>
      <div className={css.view}>
        <Stacks facts={now} value={value} />

        <div className={css.text}>
          <Buoy>The weight is under water.</Buoy>
          <div className={css.story} aria-live="polite">
            {story ? (
              <>
                <p className={css.what}>{story.what}</p>
                <ul>{story.did.map((d, i) => <li key={i}><b>{d.did}.</b> {d.why}.</li>)}</ul>
                {!story.busy && story.did.length === 0 && <p>Nothing had to move.</p>}
              </>
            ) : (
              <p className={css.intro}>
                {live ? `This is the demo company on Pharos testnet, ${whole(totalOf(facts))} right now.` : `This is a made-up company with ${whole(totalOf(facts))}.`} One disc is ${value.toLocaleString("en-US")}. The higher it hangs, the sooner it can pay a bill.
              </p>
            )}
          </div>
          <div className={css.events}>
            {(Object.keys(EVENTS) as Event[]).map((e) => <button key={e} disabled={story?.busy} onClick={() => happen(e)}>{EVENTS[e]}</button>)}
            {story && !story.busy && <button className={css.again} onClick={() => { setStory(null); setNow(facts); }}>Start over</button>}
          </div>
          <p className={css.fine}>Worked out in your browser by the rules that run in the agent. Nothing here is sent.</p>
        </div>
      </div>
    </section>
  );
}
