"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { DAY, ladder, type Facts } from "@/lib/facts";
import { longDay, shortName, whole } from "@/lib/format";
import css from "./Ladder.module.css";

const DAYS = 100, HEIGHT = 330, TOP = 34, LEFT = 58, BOTTOM = 34;
/** A round number at or above the largest value, that splits into three or four even steps. */
const scale = (most: number) => {
  const ten = 10 ** Math.floor(Math.log10(Math.max(most, 1)));
  const step = [0.25, 0.5, 1, 2, 2.5].map((n) => n * ten).find((n) => most / n <= 4) ?? ten * 5;
  return { step, top: Math.ceil((most * 1.02) / step) * step };
};
const axis = (n: number) => (n >= 1e6 ? `$${n / 1e6}M` : n >= 10_000 ? `$${n / 1e3}K` : `$${n.toLocaleString("en-US")}`);

/** The coming hundred days as one line: what the treasury can reach, down with every bill and up with every payday. */
export function Ladder({ facts }: { facts: Facts }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1180);
  const [near, setNear] = useState<number | null>(null);
  useEffect(() => {
    const watch = new ResizeObserver(([e]) => setWidth(Math.max(320, e.contentRect.width)));
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);

  const { start, rungs } = useMemo(() => ladder(facts, facts.now + DAYS * DAY), [facts]);
  const { step, top } = scale(Math.max(1e9, Number(start), ...rungs.map((r) => Number(r.after))) / 1e6);
  const x = (time: number) => LEFT + ((time - facts.now) / (DAYS * DAY)) * (width - LEFT);
  const y = (v: bigint | number) => TOP + (1 - Math.max(typeof v === "bigint" ? Number(v) / 1e6 : v, 0) / top) * (HEIGHT - TOP - BOTTOM);

  let line = `M${LEFT} ${y(start).toFixed(1)}`;
  for (const r of rungs) line += `H${x(r.time).toFixed(1)}V${y(r.after).toFixed(1)}`;
  line += `H${width}`;
  const low = rungs.reduce<number>((l, r, i) => (l < 0 || r.after < rungs[l].after ? i : l), -1);
  const dry = rungs.find((r) => r.after < 0n);
  const mark = dry ?? rungs[low];
  const words = dry ? `Runs dry on ${longDay(dry.time)}, ${whole(-dry.after)} short` : mark ? `Lowest on ${longDay(mark.time)}, ${whole(mark.after)}` : "No bills ahead";
  // The words go under the line where there is room, and over it where there is not.
  const at = mark ? x(mark.time) : 0, right = at < 400, long = 12 + words.length * 8.8;
  const passed = [start, ...rungs.map((r) => r.after)].filter((_, i) => {
    const from = i ? x(rungs[i - 1].time) : LEFT, to = i < rungs.length ? x(rungs[i].time) : width;
    return right ? from < at + long && to > at : from < at && to > at - long;
  }).map(y);
  const under = Math.max(...passed) + 26, spot = under < y(0) - 8 ? under : Math.min(...passed) - 13;
  const months: number[] = [];
  for (let d = new Date(facts.now * 1000), m = d.getUTCMonth() + 1; ; m++) {
    const t = Date.UTC(d.getUTCFullYear(), m, 1) / 1000;
    if (t > facts.now + (DAYS - 4) * DAY) break;
    months.push(t);
  }
  const name = (r: (typeof rungs)[number]) => (r.kind === "bill" ? r.label : `Payday at ${shortName(r.label)}`);
  const shown = near === null ? null : rungs[near];
  const point = (e: React.PointerEvent) => {
    if (!rungs.length) return;
    const at = e.clientX - box.current!.getBoundingClientRect().left;
    setNear(rungs.reduce((b, r, i) => (Math.abs(x(r.time) - at) < Math.abs(x(rungs[b].time) - at) ? i : b), 0));
  };

  return (
    <figure className={css.ladder}>
      <figcaption>
        <b>What it can reach in the next {DAYS} days, if nothing else changes</b>
        <span><i data-kind="bill" /> a bill goes out <i data-kind="payday" /> a vault pays out</span>
      </figcaption>
      <div ref={box} className={css.plot} onPointerMove={point} onPointerLeave={() => setNear(null)}>
        <svg width={width} height={HEIGHT} role="img" aria-label={`Starts at ${whole(start)}. ${words}.`}>
          {Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step).map((v) => (
            <g key={v}><line x1={LEFT} x2={width} y1={y(v)} y2={y(v)} className={css.grid} /><text x={LEFT - 12} y={y(v) + 5} textAnchor="end">{axis(v)}</text></g>
          ))}
          {months.map((t) => <text key={t} x={x(t)} y={HEIGHT - 6} textAnchor="middle">{longDay(t)}</text>)}
          <path d={`${line}V${y(0)}H${LEFT}Z`} className={css.area} />
          <path d={line} className={css.line} />
          {shown && <line x1={x(shown.time)} x2={x(shown.time)} y1={TOP - 14} y2={y(0)} className={css.cross} />}
          {rungs.map((r, i) => <circle key={i} cx={x(r.time)} cy={y(r.after)} r={i === near ? 7 : 4.5} data-kind={r.kind} className={css.dot} />)}
          {mark && near === null && (
            <text x={at + (right ? 12 : -12)} y={spot} textAnchor={right ? "start" : "end"} className={css.low}>{words}</text>
          )}
        </svg>
        {shown && (
          <div className={css.tip} style={{ left: x(shown.time), top: y(shown.after), "--shift": x(shown.time) > width - 240 ? "-100%" : "0%" } as React.CSSProperties}>
            <b>{whole(shown.after)}</b>
            <span>{longDay(shown.time)}</span>
            <span>{name(shown)}, {shown.kind === "bill" ? "−" : "+"}{whole(shown.amount)}</span>
          </div>
        )}
      </div>
      <details>
        <summary>Show it as a list</summary>
        <table>
          <thead><tr><th>Date</th><th>What</th><th>Amount</th><th>Within reach after</th></tr></thead>
          <tbody>{rungs.map((r, i) => <tr key={i}><td>{longDay(r.time)}</td><td>{name(r)}</td><td>{r.kind === "bill" ? "−" : "+"}{whole(r.amount)}</td><td>{whole(r.after)}</td></tr>)}</tbody>
        </table>
      </details>
    </figure>
  );
}
