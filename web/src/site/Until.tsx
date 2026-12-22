"use client";
import { useEffect, useState } from "react";

/** Counts down to a moment. The server's clock fills in until the visitor's takes over. */
export function Until({ time, from }: { time: number; from: number }) {
  const [now, setNow] = useState(from);
  useEffect(() => {
    const tick = () => setNow(Math.floor(Date.now() / 1000));
    const first = setTimeout(tick, 0), timer = setInterval(tick, 1_000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, []);
  const left = Math.max(0, time - now), two = (n: number) => String(n).padStart(2, "0");
  const parts = [[Math.floor(left / 86_400), "days"], [Math.floor(left / 3_600) % 24, "hours"], [Math.floor(left / 60) % 60, "minutes"], [left % 60, "seconds"]] as const;
  return (
    <div role="timer" aria-label={`${parts[0][0]} days and ${parts[1][0]} hours left`}>
      {parts.map(([n, unit], i) => <span key={unit}><b>{i ? two(n) : n}</b><i>{n === 1 ? unit.slice(0, -1) : unit}</i></span>)}
    </div>
  );
}
