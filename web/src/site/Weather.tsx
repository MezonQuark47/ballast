"use client";
import { useEffect, useRef, useState } from "react";
import { calm, mood, theSea, withSea } from "@/sea/stage";
import css from "./Weather.module.css";

const WIDTH = 320, MID = 34;
/** The line itself is the scale: flat water on the left, a storm on the right. */
const wave = (x: number, t: number) => {
  const a = 1 + 15 * (x / WIDTH) ** 1.7;
  return { y: MID + Math.sin(x * 0.082 - t * 2.1) * a, slope: Math.cos(x * 0.082 - t * 2.1) * a * 0.082 };
};

/** Lets the visitor call up a storm, to see that the letters right themselves. */
export function Weather() {
  const [value, setValue] = useState(0);
  const at = useRef(0), line = useRef<SVGPathElement>(null), done = useRef<SVGPathElement>(null), ball = useRef<SVGGElement>(null);

  useEffect(() => withSea((sea) => sea.weather(mood.weather)), []);
  useEffect(() => () => { mood.weather = 0; theSea()?.weather(0); }, []);
  useEffect(() => {
    const still = calm();
    let frame = 0, shown = 0;
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      if (window.scrollY > window.innerHeight) return;
      const t = still ? 0 : now / 1000;
      shown += (at.current - shown) * 0.16;
      const trace = (to: number) => {
        let d = "";
        for (let x = 0; x <= to; x += 4) d += `${x ? "L" : "M"}${x} ${wave(x, t).y.toFixed(1)}`;
        return d;
      };
      line.current?.setAttribute("d", trace(WIDTH));
      done.current?.setAttribute("d", trace(shown * WIDTH));
      const w = wave(shown * WIDTH, t);
      ball.current?.setAttribute("transform", `translate(${(shown * WIDTH).toFixed(1)} ${(w.y - 5).toFixed(1)}) rotate(${(Math.atan(w.slope) * 30).toFixed(1)})`);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, []);

  const set = (v: number) => {
    setValue(v);
    at.current = mood.weather = v;
    theSea()?.weather(v);
  };

  return (
    <div className={css.weather}>
      <p>{value < 0.12 ? "Push a letter. It comes back up." : value < 0.6 ? "Getting rough. Still upright." : "This is a storm. Push one now."}</p>
      <div className={css.scale}>
        <svg viewBox={`-14 0 ${WIDTH + 28} 68`} aria-hidden="true">
          <path ref={line} className={css.line} />
          <path ref={done} className={css.done} />
          <g ref={ball} transform={`translate(0 ${MID - 5})`}>
            <clipPath id="float"><circle r="12" /></clipPath>
            <g clipPath="url(#float)"><rect x="-12" y="-12" width="24" height="24" fill="#fff0d9" /><rect x="-12" y="2.4" width="24" height="10" fill="#ea3f23" /><rect x="-12" y="1" width="24" height="2.2" fill="#1c2350" /></g>
          </g>
        </svg>
        <input type="range" min={0} max={1} step={0.01} value={value} aria-label="Weather, from calm to storm" onChange={(e) => set(Number(e.target.value))} />
      </div>
      <div className={css.ends} aria-hidden="true"><button tabIndex={-1} onClick={() => set(0)}>Calm</button><button tabIndex={-1} onClick={() => set(1)}>Storm</button></div>
    </div>
  );
}
