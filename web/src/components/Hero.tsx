"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { money, percent } from "@/lib/format";
import { Orb } from "./Orb";

const between = (p: number, a: number, b: number) => Math.max(0, Math.min(1, (p - a) / (b - a)));

/** One long scene. Scrolling names the parts of the sphere, then drains it. */
export function Hero({ total, reach }: { total: number | null; reach: number }) {
  const scene = useRef<HTMLElement>(null);
  const [p, setP] = useState(0);

  useEffect(() => {
    if (total === null) return;
    const read = () => {
      const box = scene.current!.getBoundingClientRect();
      setP(Math.max(0, Math.min(1, -box.top / (box.height - innerHeight))));
    };
    read();
    addEventListener("scroll", read, { passive: true });
    addEventListener("resize", read);
    return () => { removeEventListener("scroll", read); removeEventListener("resize", read); };
  }, [total]);

  const level = 1 - between(p, 0.56, 0.86);
  const step = p < 0.16 ? 0 : p < 0.54 ? 1 : 2;

  return (
    <section ref={scene} className={total === null ? "scene short" : "scene"} data-step={step}>
      <div className="stage">
        <div className="frame">
          <Orb level={level} label="A glass sphere. Heavy steel fills the lower half and a layer of green liquid lies on top." />
          {total !== null && (
            <>
              <p className="tag liquid"><b>{money(reach * level)}</b> liquid, can leave now</p>
              <p className="tag solid"><b>{money(total - reach)}</b> lent out, has to wait</p>
            </>
          )}
        </div>
        <div className="words" data-on={step === 0 || undefined}>
          <h1>Earn on idle USDC.<br />Keep a way out.</h1>
          <p>Ballast is a treasury contract on Pharos. You set the limits, an agent moves the cash between vaults, and only you can withdraw.</p>
          <p className="buttons"><Link href="/treasury" className="btn">Open the demo treasury</Link><a href="#limits" className="btn quiet">See the limits</a></p>
        </div>
        {total !== null && (
          <>
            <div className="words" data-on={step === 1 || undefined}>
              <h2>Only {percent(reach / total)} of this money can move.</h2>
              <p>Two USDC vaults on Pharos hold {money(total)}. Most of it is out on loan. The green part is all that depositors can take back today.</p>
            </div>
            <div className="words" data-on={step === 2 || undefined}>
              <h2>Whoever leaves last, waits.</h2>
              <p>When the liquid runs out, everyone else is stuck until borrowers repay. So Ballast keeps your share small enough to get out, and leaves early when a vault runs low.</p>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
