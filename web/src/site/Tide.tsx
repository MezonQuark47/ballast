"use client";
import { useEffect, useRef, useState } from "react";
import { calm } from "@/sea/stage";
import css from "./Tide.module.css";

// Results of web/scripts/fork-scenario.ts on a copy of mainnet, 22 December 2026. The rules ran alone, without a model.
const FULL = 2_934_474, DRAINED = 293_447, AFTER = 54_443;
const STEPS: { title: string; ours: number; more?: boolean; text: string }[] = [
  { title: "We made the tide go out.", ours: 252_615, text: "On a copy of Pharos mainnet we gave a test treasury $400,000 in cash and $105,332 in Axil Prime Credit. The agent asked Axil for $50,000, because an invoice would have come up short, and put the spare cash into two USDC vaults. This is the larger one, Reservoir, on 22 December 2026." },
  { title: "Then the biggest holder left.", ours: 252_615, text: "One address owns nearly all of Reservoir. On our copy it took $2,641,026 out in one go. What is left has to do for everybody who still wants to leave." },
  { title: "The agent got out on its next look.", ours: 13_611, more: true, text: "It took $239,005 back in one transaction. The $13,611 it left behind is a quarter of what the vault can still pay, so that can leave at once too." },
];
const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const ease = (x: number) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };

/** A run on a vault. The height of the water is the cash the vault can pay out, to scale. */
export function Tide() {
  const box = useRef<HTMLElement>(null), wet = useRef<HTMLDivElement>(null), buoy = useRef<HTMLDivElement>(null);
  const dry1 = useRef<HTMLSpanElement>(null), wet1 = useRef<HTMLSpanElement>(null);
  const [step, setStep] = useState(0);

  useEffect(() => {
    const still = calm();
    let frame = 0;
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      const r = box.current!.getBoundingClientRect(), w = window.innerWidth, h = window.innerHeight;
      if (r.top > h || r.bottom < 0) return;
      const p = Math.min(1, Math.max(0, -r.top / (r.height - h))), t = still ? 0 : now / 1000;
      const drain = ease((p - 0.24) / 0.24), out = ease((p - 0.7) / 0.13);
      const level = FULL + (DRAINED - FULL) * drain + (AFTER - DRAINED) * out;
      const top = h * (1 - 0.86 * (level / FULL));
      const swell = 5 + 13 * Math.sin(Math.PI * drain) + 9 * Math.sin(Math.PI * out);
      const wave = (x: number) => top + Math.sin(x * 0.0052 + t * 1.25) * swell + Math.sin(x * 0.0117 - t * 1.7) * swell * 0.45;
      let d = `M0 ${h + 2}`;
      for (let x = 0; x <= w + 24; x += 24) d += `L${x} ${wave(x).toFixed(1)}`;
      wet.current!.style.clipPath = `path("${d}V${h + 2}Z")`;
      const text = usd(level);
      if (dry1.current!.textContent !== text) dry1.current!.textContent = wet1.current!.textContent = text;
      const bx = w * (0.7 - 0.02 * Math.sin(t * 0.4)), slope = Math.atan((wave(bx + 12) - wave(bx - 12)) / 24);
      buoy.current!.style.transform = `translate(${bx.toFixed(1)}px, ${Math.min(wave(bx), h - 44).toFixed(1)}px) rotate(${(slope * 1.4).toFixed(3)}rad)`;
      setStep(p < 0.27 ? 0 : p < 0.74 ? 1 : 2);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, []);

  const number = (ref: React.RefObject<HTMLSpanElement | null>) => <p className={css.number}><span ref={ref}>{usd(FULL)}</span><small>The vault can pay out</small></p>;
  return (
    <section id="drill" ref={box} className={css.tide} data-cover="paper" suppressHydrationWarning>
      <div className={css.view}>
        <div className={css.dry} aria-hidden="true">{number(dry1)}</div>
        <div ref={wet} className={css.wet} aria-hidden="true">{number(wet1)}</div>
        <div ref={buoy} className={css.buoy}>
          <svg viewBox="-60 -60 120 120" aria-hidden="true">
            <clipPath id="tide-ball"><circle r="52" /></clipPath>
            <g clipPath="url(#tide-ball)"><rect x="-60" y="-60" width="120" height="120" fill="#fff0d9" /><rect x="-60" y="4" width="120" height="60" fill="#ea3f23" /><rect x="-60" y="-1" width="120" height="8" fill="#1c2350" /></g>
          </svg>
          <p>Ours<b>{usd(STEPS[step].ours)}</b></p>
        </div>
        <ol className={css.steps}>
          {STEPS.map((s, i) => <li key={s.title} data-on={i === step || undefined} aria-hidden={i !== step}><h2>{s.title}</h2><p>{s.text}</p>{s.more && <p className={css.source}>The heights are to scale. The rules ran alone here, without a model. <a className="link" href="https://github.com/MezonQuark47/ballast/blob/main/web/scripts/fork-scenario.ts">Run it yourself</a></p>}</li>)}
        </ol>
      </div>
    </section>
  );
}
