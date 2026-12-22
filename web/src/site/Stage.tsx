"use client";
import Lenis from "lenis";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import type { Sea } from "@/sea/sea";
import { calm, mood, setSea } from "@/sea/stage";
import css from "./Stage.module.css";

const part = (x: number) => Math.min(1, Math.max(0, x));

/** Without motion the dive is a row of pictures. These are the depths they are taken at. */
const shot = (dive: number, dawn: number) => (dive < 0.5 ? 0 : dive < 1.6 ? 1 : dawn ? (dive < 2.7 ? 2.4 : 3) : dive < 2.35 ? 2 : dive < 2.8 ? 2.55 : 3);

/**
 * The sea behind every page. Sections say how deep the camera is with data-dive="from to", or "from to 1" for morning
 * light, and get their own scroll progress back as --p. One with data-early takes over as soon as it comes into view.
 * Sections marked data-cover hide the sea, so it can rest then.
 */
export function Stage() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const scroll = useRef<Lenis | null>(null);
  const path = usePathname();

  useEffect(() => {
    const root = document.documentElement;
    let still = calm();
    let sea: Sea | null = null, gone = false, frame = 0, last = window.scrollY;
    if (!still) scroll.current = new Lenis({ anchors: true, lerp: 0.12 });

    const follow = (now: number) => {
      frame = requestAnimationFrame(follow);
      scroll.current?.raf(now);
      const h = window.innerHeight;
      let dive = 0, dawn = 0, covered = false, tone = "water";
      for (const el of document.querySelectorAll<HTMLElement>("[data-dive], [data-cover]")) {
        const r = el.getBoundingClientRect();
        // Next keeps the page one came from, without a box.
        if (!r.height) continue;
        const p = part(-r.top / Math.max(r.height - h, 1));
        el.style.setProperty("--p", p.toFixed(4));
        if (el.dataset.dive && r.top <= (el.dataset.early === undefined ? 1 : h)) {
          const [from, to, morning = 0] = el.dataset.dive.split(" ").map(Number);
          dive = from + (to - from) * p;
          dawn = morning;
        }
        if (el.dataset.cover !== undefined) {
          if (r.top <= 0 && r.bottom >= h) covered = true;
          if (r.top <= 44 && r.bottom > 44) tone = el.dataset.cover || "paper";
        }
      }
      // Over a bright sky the navigation is dark, as it is over paper.
      if (tone === "water" && dive < 0.4 && mood.weather < 0.45) tone = "paper";
      root.dataset.tone = tone;
      const y = window.scrollY;
      if (Math.abs(y - last) > 6) {
        root.dataset.nav = y > last && y > h * 0.5 ? "away" : "here";
        last = y;
      }
      root.style.setProperty("--dive", dive.toFixed(3));
      sea?.dive(still ? shot(dive, dawn) : dive);
      sea?.dawn(dawn);
      sea?.rest(covered);
    };
    frame = requestAnimationFrame(follow);

    const start = async () => {
      if (!canvas.current) return;
      if (!document.createElement("canvas").getContext("webgl2")) {
        root.dataset.sea = "none";
        return;
      }
      const { createSea } = await import("@/sea/sea");
      if (gone) return;
      sea = createSea(canvas.current, { still, tired: () => { still = true; root.dataset.still = ""; } });
      setSea(sea);
      root.dataset.sea = "on";
    };
    start().catch((e) => {
      console.error("The sea did not start", e);
      root.dataset.sea = "none";
    });

    return () => {
      gone = true;
      cancelAnimationFrame(frame);
      scroll.current?.destroy();
      scroll.current = null;
      setSea(null);
      sea?.dispose();
      delete root.dataset.sea;
      delete root.dataset.still;
    };
  }, []);

  useEffect(() => { if (!window.location.hash) scroll.current?.scrollTo(0, { immediate: true, force: true }); }, [path]);

  return (
    <div className={css.stage} data-page={path === "/" ? "front" : "inside"} aria-hidden="true">
      <div className={css.still} />
      <canvas ref={canvas} />
    </div>
  );
}
