"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { parseEventLogs, zeroAddress, type Address } from "viem";
import { factoryAbi } from "@/lib/abi";
import { deployment, hostedAgent } from "@/lib/deployment";
import type { Draft } from "@/lib/draft";
import { REPEATS, apply, type Facts } from "@/lib/facts";
import { whole } from "@/lib/format";
import { plan } from "@/lib/planner";
import { blank, change, rulesOf, toUnits, type Rules } from "@/lib/rules";
import { openArgs } from "@/lib/treasury";
import { theSea } from "@/sea/stage";
import { Stacks } from "@/site/Stacks";
import { BillList, LimitList, Mandate, VaultList } from "./Fields";
import css from "./Opening.module.css";
import { useAside } from "./useAside";
import type { Sign } from "./useSign";
import { Wallet } from "./Wallet";

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** A draft from the model, as if the owner had typed it into the form. */
const typed = (d: Draft, base: Facts): Rules => ({
  mandate: d.mandate,
  limits: { ...rulesOf(base).limits, minCashBps: String(d.reserve), maxLossBps: String(d.loss), maxTermBps: String(d.term), billDays: String(d.billDays) },
  caps: Object.fromEntries(base.vaults.map((v) => [v.address, String(d.caps.find((c) => same(c.vault, v.address))?.percent ?? 0)])),
  groups: rulesOf(base).groups, dropped: [],
  added: d.bills.map((b) => ({ label: b.label, to: b.to, usd: b.usd.toLocaleString("en-US"), date: b.date, repeat: REPEATS.indexOf(b.repeat) as 0 | 1 | 2 })),
});

/** From a few sentences to a treasury of one's own. The water shows what the rules would do while they are being written. */
export function Opening({ offered, live, words, connected, busy, sign, onOpen, onLeave }: {
  offered: Facts; live: boolean; words: string; connected: boolean; busy: boolean; sign: Sign; onOpen: (treasury: Address) => void; onLeave: () => void;
}) {
  const [cash, setCash] = useState("10,000");
  const base = useMemo(() => blank(offered, deployment, toUnits(cash) ?? 0n), [offered, cash]);
  const [rules, setRules] = useState<Rules>(() => rulesOf(base));
  const [text, setText] = useState(words);
  const [state, setState] = useState<"asking" | "drafting" | "ready">("asking");
  const [note, setNote] = useState("");
  const form = useRef<HTMLDivElement>(null), started = useRef(false);
  const aside = useAside();

  const c = useMemo(() => change(base, rules), [base, rules]);
  const start = useMemo(() => { const p = plan({ ...c.after, bills: c.after.bills.filter((b) => b.due > c.after.now) }); return apply(p.after, p.may).facts; }, [c]);
  const problems = [...(rules.mandate.trim() ? [] : ["Write at least one sentence for the agent."]), ...c.problems];

  const draft = async (sentences: string) => {
    setState("drafting");
    setNote("");
    theSea()?.think(true);
    const answer = await fetch("/api/draft", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: sentences }) })
      .then((r) => r.json() as Promise<Draft | { error: string }>, () => ({ error: "The site did not answer. You can fill in the form yourself." }));
    theSea()?.think(false);
    if ("error" in answer) {
      setRules((r) => ({ ...r, mandate: r.mandate || sentences }));
      setNote(answer.error);
    } else {
      setRules(typed(answer, base));
      setNote(answer.note);
    }
    setState("ready");
    setTimeout(() => form.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
  };
  // Words written on the front page are already waiting.
  useEffect(() => {
    if (!words || started.current) return;
    started.current = true;
    const t = setTimeout(() => void draft(words), 0);
    return () => { clearTimeout(t); started.current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for the words it was opened with
  }, []);

  const open = async () => {
    const receipt = await sign(hostedAgent ? "Your treasury is open, and the agent works for you." : "Your treasury is open.",
      () => ({ address: deployment.factory, abi: factoryAbi, functionName: "create", args: openArgs(deployment, hostedAgent ?? zeroAddress, c.terms) }));
    const [made] = receipt ? parseEventLogs({ abi: factoryAbi, eventName: "TreasuryCreated", logs: receipt.logs }) : [];
    if (made) onOpen(made.args.treasury);
  };

  const fields = { rules, set: setRules, after: c.after, locked: false };
  return (
    <section className={css.opening} data-dive="1 1" suppressHydrationWarning>
      <div className={css.water}>
        <Stacks facts={start} tight />
        <p>With $<input inputMode="decimal" value={cash} size={Math.max(cash.length, 3)} aria-label="Amount to try the rules with" onChange={(e) => setCash(e.target.value)} /> in it, the rules alone would start like this. The agent reads your words as well and may choose differently.</p>
      </div>

      <div ref={aside} className={`sheet ${css.paper}`}>
        <button className="link" onClick={onLeave}>Look at the demo treasury instead</button>
        <h1>Tell it about your money.</h1>
        <form className={css.tell} onSubmit={(e) => { e.preventDefault(); void draft(text.trim()); }}>
          <textarea rows={4} maxLength={2_000} value={text} aria-label="Describe your money in a few sentences" onChange={(e) => setText(e.target.value)}
            placeholder="We are a small bakery with $40,000. Wages of $6,000 go out on the 1st. Keep it safe, we may buy an oven in spring." />
          <div>
            <button className="btn" disabled={state === "drafting" || text.trim().length < 10}>{state === "drafting" ? "Reading it" : state === "ready" ? "Draft it again" : "Draft my treasury"}</button>
            {state === "asking" && <button type="button" className="link" onClick={() => { setRules((r) => ({ ...r, mandate: r.mandate || text.trim() })); setState("ready"); }}>Fill it in myself</button>}
          </div>
          <small>Your words go to the model to write the draft. Leave out names and anything private: the instructions end up on a public chain.</small>
        </form>

        {state !== "asking" && (
          <div ref={form} className={css.form} data-busy={state === "drafting" || undefined}>
            {note && <p className={css.note}>{note}</p>}
            <h2>Its instructions</h2>
            <Mandate {...fields} />
            <h2>Bills</h2>
            <BillList {...fields} base={base} />
            <h2>Limits it cannot cross</h2>
            <LimitList {...fields} />
            <h2>Vaults it may use</h2>
            <VaultList {...fields} />

            <div className={css.sign}>
              {problems.length > 0 && <ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
              {!live ? <p>The testnet does not answer right now, so nothing can be opened. Try again in a few minutes.</p>
                : connected ? <button className="btn" disabled={busy || problems.length > 0 || state === "drafting"} onClick={open}>Open the treasury</button>
                  : <Wallet plain />}
              <small>This makes a contract on the Pharos Atlantic testnet that only you can take money out of. {hostedAgent && "The Ballast agent starts to work for it. You can switch it off whenever you like."} It starts empty. You can put {whole(base.cash)} of play money in right after.</small>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
