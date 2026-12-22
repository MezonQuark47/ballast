"use client";
import { Fragment, useEffect, useRef } from "react";

/** A headline whose letters bob up one after another when it comes into view. */
export function Buoy({ children, as: Tag = "h2", className = "" }: { children: string; as?: "h1" | "h2" | "h3" | "p"; className?: string }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const el = ref.current!;
    const seen = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      el.dataset.up = "";
      seen.disconnect();
    }, { threshold: 0.3 });
    seen.observe(el);
    return () => seen.disconnect();
  }, []);

  let i = 0;
  return (
    <Tag ref={ref} className={`buoy ${className}`} aria-label={children}>
      {children.split(" ").map((word, w) => (
        <Fragment key={w}>
          {w > 0 && " "}
          <span aria-hidden="true">
            {[...word].map((c, k) => <i key={k} style={{ "--i": i++, "--turn": `${((i * 47) % 26) - 13}deg` } as React.CSSProperties}>{c}</i>)}
          </span>
        </Fragment>
      ))}
    </Tag>
  );
}
