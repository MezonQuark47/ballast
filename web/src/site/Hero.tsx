import Link from "next/link";
import css from "./Hero.module.css";
import { Weather } from "./Weather";

export function Hero() {
  return (
    <section id="top" className={css.hero} data-dive="0 1" suppressHydrationWarning>
      <div className={css.view}>
        <div className={css.text}>
          <h1><span className="hidden">Ballast. </span>An AI treasurer for company cash on Pharos.</h1>
          <p>It reads your instructions, pays the bills on their day and puts the rest of the USDC to work in real-world asset vaults. It can move money. It can&apos;t take any.</p>
          <div className={css.actions}>
            <Link href="/treasury#open" className="btn">Open a treasury</Link>
            <a href="#weights" className="link">See what keeps it upright</a>
          </div>
        </div>
        <Weather />
      </div>
    </section>
  );
}
