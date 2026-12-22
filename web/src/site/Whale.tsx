"use client";
import { useEffect, useRef } from "react";
import { theSea } from "@/sea/stage";
import css from "./Whale.module.css";

/** The whale in the deep is the one address that holds most of a vault. This is its name tag. */
export function Whale({ share, vault }: { share: string; vault: string }) {
  const tag = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let frame = 0;
    const follow = () => {
      frame = requestAnimationFrame(follow);
      const el = tag.current, at = theSea()?.whale();
      if (!el) return;
      const { top } = el.parentElement!.getBoundingClientRect(), h = window.innerHeight;
      el.dataset.seen = String(Boolean(at) && top < h * 0.35 && top > -h * 0.55);
      if (at) el.style.transform = `translate(-50%, 0) translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px)`;
    };
    frame = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(frame);
  }, []);
  return <div ref={tag} className={css.whale} aria-hidden="true"><em>The biggest holder</em><b>{share}</b><span>of {vault}</span></div>;
}
