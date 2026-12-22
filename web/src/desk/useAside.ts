"use client";
import { useEffect, useState } from "react";
import { theSea, withSea } from "@/sea/stage";

/** Tells the scene how much of its right side a panel covers, so the weights keep to the rest. Give the result to ref. */
export function useAside() {
  const [panel, setPanel] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!panel) return;
    const stop = withSea((sea) => sea.aside(panel.offsetWidth));
    const watch = new ResizeObserver(() => theSea()?.aside(panel.offsetWidth));
    watch.observe(panel);
    return () => { stop(); watch.disconnect(); theSea()?.aside(0); };
  }, [panel]);
  return setPanel;
}
