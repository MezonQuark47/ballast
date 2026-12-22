"use client";
import type { Address } from "viem";
import { onDemand, totalOf, type Facts, type Limits } from "@/lib/facts";
import { inWords, longDay, percent, short, shortName, whole } from "@/lib/format";
import { isoDay, newBill, type BillInput, type LimitInputs, type Rules } from "@/lib/rules";
import css from "./Fields.module.css";

export type Form = {
  rules: Rules;
  set: (rules: Rules) => void;
  /** The treasury with the changes in place. */
  after: Facts;
  /** Visitors read, owners write. */
  locked: boolean;
};

function Num({ value, set, label, unit = "%", locked }: { value: string; set: (v: string) => void; label: string; unit?: string; locked: boolean }) {
  if (locked) return <b className={css.fixed}>{value}{unit}</b>;
  return (
    <span className={css.num}>
      <input inputMode="decimal" value={value} aria-label={label} style={{ width: `${Math.max(value.length, 1) + 0.3}ch` }} onChange={(e) => set(e.target.value.slice(0, 6))} onFocus={(e) => e.target.select()} />{unit}
    </span>
  );
}

export function Mandate({ rules, set, locked }: Form) {
  if (locked) return <blockquote className={css.mandate}>{rules.mandate || "The owner left no instructions, so plain rules decide."}</blockquote>;
  return (
    <textarea className={css.mandate} value={rules.mandate} maxLength={1_200} aria-label="Instructions for the agent" onChange={(e) => set({ ...rules, mandate: e.target.value })}
      placeholder="What is this money for? What comes first, and what should it stay out of?" />
  );
}

/** The limits, written out as the sentences they are. */
export function LimitList({ rules, set, after, locked }: Form) {
  const field = (key: keyof Limits, label: string, unit?: string) =>
    <Num value={rules.limits[key]} set={(v) => set({ ...rules, limits: { ...rules.limits, [key]: v } satisfies LimitInputs })} label={label} unit={unit} locked={locked} />;
  return (
    <ul className={css.limits}>
      <li>Always keep {field("minCashBps", "Share kept in cash")} in cash.</li>
      <li>Have the bills of the next {field("billDays", "Days of bills covered in cash", " days")} ready.</li>
      <li>Leave a vault that falls {field("maxLossBps", "Loss limit")} below its best price.</li>
      <li>Put at most {field("maxTermBps", "Cap on fixed-date vaults")} where money comes back only on fixed dates.</li>
      {Object.entries(after.groups).map(([id, g]) => (
        <li key={id}>Lend at most <Num value={rules.groups[Number(id)] ?? ""} set={(v) => set({ ...rules, groups: { ...rules.groups, [id]: v } })} label={`Cap on ${g.name}`} locked={locked} /> out as {g.name.toLowerCase()}, all vaults together.</li>
      ))}
      <li>Lose at most {field("dailyCostBps", "Daily cost limit")} a day to fees and rounding.</li>
    </ul>
  );
}

export function VaultList({ rules, set, after, locked, earned }: Form & { earned?: Record<Address, bigint | null> }) {
  const total = totalOf(after);
  const most = Math.max(1, ...after.vaults.map((v) => Math.max(v.maxBps, total ? Number((v.held * 10_000n) / total) : 0)));
  return (
    <ul className={css.vaults}>
      {after.vaults.map((v) => {
        const share = total ? Number((v.held * 10_000n) / total) : 0;
        const gain = earned?.[v.address] ?? 0n, earnings = gain >= 1_000_000n ? `, earned ${whole(gain)}` : gain <= -1_000_000n ? `, lost ${whole(-gain)}` : "";
        return (
          <li key={v.address}>
            <h3>{shortName(v.name)}</h3>
            <p className={css.cap}>at most <Num value={rules.caps[v.address] ?? ""} set={(x) => set({ ...rules, caps: { ...rules.caps, [v.address]: x } })} label={`Cap for ${shortName(v.name)}`} locked={locked} /></p>
            <div className={css.bar} role="img" aria-label={`Holds ${whole(v.held)}, ${share / 100}% of the treasury. The cap is ${v.maxBps / 100}%.`}>
              <i style={{ width: `${(v.maxBps / most) * 100}%` }} /><b style={{ width: `${(share / most) * 100}%` }} />
            </div>
            <p className={css.about}>
              {v.held > 0n && <span>Holds {whole(v.held)}{earnings}</span>}
              <span>{v.apy === null ? "Yield not known yet" : `Paid ${percent(v.apy)} a year lately`}</span>
              <span>{v.term ? (v.payout ? `Pays on ${longDay(v.payout.payday)} if asked by ${longDay(v.payout.noticeBy)}` : "Takes no exit requests now") : v.held > 0n ? `${whole(onDemand(v))} could leave now` : `Has ${whole(v.free)} free to pay out`}</span>
              {!v.ok && <span>Not reporting a price</span>}
            </p>
          </li>
        );
      })}
    </ul>
  );
}

export function BillList({ rules, set, after, base, locked }: Form & { base: Facts }) {
  const edit = (i: number, part: Partial<BillInput>) => set({ ...rules, added: rules.added.map((b, k) => (k === i ? { ...b, ...part } : b)) });
  const kept = base.bills.filter((b) => !rules.dropped.includes(b.id)).sort((a, b) => a.due - b.due);
  return (
    <div className={css.bills}>
      {kept.length > 0 && (
        <table>
          <thead><tr><th>Bill</th><th>Amount</th><th>Next</th><th>Paid to</th>{!locked && <th><span className="hidden">Change</span></th>}</tr></thead>
          <tbody>{kept.map((b) => (
            <tr key={b.id}><td>{b.label}</td><td>{whole(b.amount)}</td><td>{longDay(b.due)}{["", ", then weekly", ", then monthly"][b.repeat]} <small>{inWords(b.due - base.now)}</small></td><td>{short(b.to)}</td>{!locked && <td><button className="link" onClick={() => set({ ...rules, dropped: [...rules.dropped, b.id] })}>Cancel it</button></td>}</tr>
          ))}</tbody>
        </table>
      )}
      {!kept.length && !rules.added.length && <p className={css.empty}>No bills yet. The agent pays them on their day, and only to the address you name here.</p>}
      {rules.added.map((b, i) => (
        <div key={i} className={css.bill}>
          <label>What for<input value={b.label} maxLength={32} placeholder="Wages" onChange={(e) => edit(i, { label: e.target.value })} /></label>
          <label>Amount in dollars<input inputMode="decimal" value={b.usd} placeholder="3,000" onChange={(e) => edit(i, { usd: e.target.value })} /></label>
          <label>First on<input type="date" value={b.date} min={isoDay(after.now + 86_400)} onChange={(e) => edit(i, { date: e.target.value })} /></label>
          <label>Then<select value={b.repeat} onChange={(e) => edit(i, { repeat: Number(e.target.value) as 0 | 1 | 2 })}><option value={0}>never again</option><option value={1}>every week</option><option value={2}>every month</option></select></label>
          <label className={css.to}>Paid to<input value={b.to} placeholder="0x…" spellCheck={false} onChange={(e) => edit(i, { to: e.target.value })} /></label>
          <button className="link" type="button" onClick={() => set({ ...rules, added: rules.added.filter((_, k) => k !== i) })}>Remove</button>
        </div>
      ))}
      {!locked && <button className="link" type="button" onClick={() => set({ ...rules, added: [...rules.added, newBill(after.now)] })}>Add a bill</button>}
    </div>
  );
}
