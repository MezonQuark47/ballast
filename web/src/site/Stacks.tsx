"use client";
import { useEffect, useMemo, useRef } from "react";
import type { Facts } from "@/lib/facts";
import { whole } from "@/lib/format";
import { discValue, discs, holds } from "@/lib/holds";
import { theSea, withSea } from "@/sea/stage";
import css from "./Stacks.module.css";

/** Hangs a treasury under the letters and keeps a name under every stack, frame by frame. Tight leaves room for text below. */
export function Stacks({ facts, value, tight = false }: { facts: Facts; value?: number; tight?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const list = useMemo(() => holds(facts), [facts]);
  const each = value ?? discValue(list, tight ? 17 : undefined);
  const stacks = useMemo(() => discs(list, each), [list, each]);
  useEffect(() => withSea((sea) => sea.stacks(stacks)), [stacks]);

  useEffect(() => {
    let frame = 0, gap = 0;
    const follow = () => {
      frame = requestAnimationFrame(follow);
      const sea = theSea();
      if (!box.current || !sea) return;
      const { top } = box.current.getBoundingClientRect();
      const { height } = sea.size();
      if (top > height || top < -height) return;
      const apart = Math.round(sea.place(1).x - sea.place(0).x);
      if (Math.abs(apart - gap) > 3) {
        gap = apart;
        box.current.style.setProperty("--gap", `${gap}px`);
      }
      [...box.current.children].forEach((label, i) => {
        const { x, y } = sea.place(i), low = height - (label as HTMLElement).offsetHeight - 14;
        (label as HTMLElement).style.transform = `translate(-50%, 0) translate(${x.toFixed(1)}px, ${Math.min(y - top + 16, low).toFixed(1)}px)`;
      });
    };
    frame = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <div ref={box} className={css.labels} data-tight={tight || undefined}>
      {list.map((h, i) => (
        <div key={h.name} className={css.label} style={{ "--colour": h.colour, "--n": i, "--discs": stacks[i].count } as React.CSSProperties}>
          <em>{h.name}</em>
          <b>{whole(h.amount)}</b>
          <span>{h.when}</span>
          <small>{h.note}</small>
        </div>
      ))}
    </div>
  );
}
