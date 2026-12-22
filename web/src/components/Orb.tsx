"use client";
import { useEffect, useRef } from "react";

// Frames come from art/orb.py: t00..t80 tilt from -28 to 28 degrees, d00..d35 drain the liquid.
const TILTS = 81;
const DRAINS = 36;
const LEAN = 28;
const url = (name: string) => `/orb/${name}.webp`;
const two = (n: number) => String(n).padStart(2, "0");

/**
 * The glass sphere. It rolls when pushed and rights itself, because its weight sits low.
 * `level` is how much liquid is left, 0 to 1. A sphere that is not full stands still.
 */
export function Orb({ level, label }: { level: number; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const target = useRef(level);
  const wake = useRef(() => {});

  useEffect(() => {
    target.current = level;
    wake.current();
  }, [level]);

  useEffect(() => {
    const el = canvas.current!;
    const ctx = el.getContext("2d")!;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const load = (name: string) => { const i = new Image(); i.src = url(name); return i; };
    const drains = Array.from({ length: DRAINS }, (_, i) => load(`d${two(i)}`));
    const tilts = still ? [] : Array.from({ length: TILTS }, (_, i) => load(`t${two(i)}`));
    const ready = (i?: HTMLImageElement) => Boolean(i?.complete && i.naturalWidth);

    let lean = 0;
    let speed = 0;
    let shown = target.current;
    let started = false;
    let raf = 0;
    let last = 0;
    let gone = false;

    /** Draws between two neighbouring frames so slow movement has no visible steps. */
    const blend = (set: HTMLImageElement[], at: number) => {
      const a = Math.floor(at);
      const mix = at - a;
      if (!ready(set[a])) return;
      ctx.globalAlpha = 1;
      ctx.drawImage(set[a], 0, 0, el.width, el.height);
      if (mix > 0.02 && ready(set[a + 1])) {
        ctx.globalAlpha = mix;
        ctx.drawImage(set[a + 1], 0, 0, el.width, el.height);
      }
    };

    const draw = () => {
      if (shown > 0.995 && Math.abs(lean) > 0.02) blend(tilts, ((lean + LEAN) / (2 * LEAN)) * (TILTS - 1));
      else blend(drains, (1 - shown) * (DRAINS - 1));
    };

    const tick = (now: number) => {
      const dt = Math.min((now - last) / 1000, 1 / 30);
      last = now;
      const full = target.current > 0.995;
      // A pendulum: pulled upright, slowed by the floor. It settles sooner when the liquid is about to move.
      speed += (-13 * lean - (full ? 0.85 : 7) * speed) * dt;
      lean += speed * dt;
      if (Math.abs(lean) > LEAN) { lean = Math.sign(lean) * LEAN; speed *= -0.25; }
      if (full || Math.abs(lean) < 0.4) {
        if (!full) lean = speed = 0;
        shown += (target.current - shown) * Math.min(1, dt * 9);
      }
      if (Math.abs(target.current - shown) < 0.002) shown = target.current;
      const resting = Math.abs(lean) < 0.03 && Math.abs(speed) < 0.05 && shown === target.current;
      if (resting) lean = speed = 0;
      draw();
      raf = resting ? 0 : requestAnimationFrame(tick);
    };
    wake.current = () => {
      if (still) { shown = target.current; draw(); return; }
      if (!raf && started && !gone) { last = performance.now(); raf = requestAnimationFrame(tick); }
    };

    if (still) drains.forEach((d) => { d.onload = draw; });
    else {
      Promise.allSettled([...tilts, ...drains].map((i) => i.decode())).then(() => {
        if (gone) return;
        started = true;
        if (target.current > 0.995) speed = 62; // arrives with a gentle rock
        wake.current();
      });
    }

    // Pushed by the pointer passing over it, or by a click on one side.
    const over = (e: PointerEvent) => {
      const box = el.getBoundingClientRect();
      const x = (e.clientX - box.left) / box.width - 0.64;
      const y = ((e.clientY - box.top) / box.height - 0.525) * (box.height / box.width);
      return Math.hypot(x, y) < 0.19 ? x : null;
    };
    const move = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || over(e) === null || !e.movementX) return;
      speed = Math.max(-95, Math.min(95, speed + e.movementX * 0.55));
      wake.current();
    };
    const down = (e: PointerEvent) => {
      const x = over(e);
      if (x === null || (e.target as Element).closest("a, button")) return;
      speed += x < 0 ? 85 : -85;
      wake.current();
    };
    addEventListener("pointermove", move, { passive: true });
    addEventListener("pointerdown", down);
    return () => {
      gone = true;
      cancelAnimationFrame(raf);
      wake.current = () => {};
      removeEventListener("pointermove", move);
      removeEventListener("pointerdown", down);
    };
  }, []);

  return <canvas ref={canvas} className="orb" width={1760} height={990} role="img" aria-label={label} style={{ backgroundImage: `url(${url("t40")})` }} />;
}
