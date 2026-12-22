"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import css from "./Dawn.module.css";

/** The key under which the front page hands a visitor's words to the app. They never leave the browser on the way. */
export const WORDS = "ballast words";

export function Dawn() {
  const router = useRouter();
  const [text, setText] = useState("");
  const go = () => {
    try { if (text.trim()) sessionStorage.setItem(WORDS, text.trim()); } catch { /* the app then starts empty */ }
    router.push("/treasury");
  };
  return (
    <section id="start" className={css.dawn} data-dive="3 0 1" data-early="" suppressHydrationWarning>
      <div className={css.view}>
        <form className={css.form} onSubmit={(e) => { e.preventDefault(); go(); }}>
          <h2>Tell it about your money.</h2>
          <div className={css.field}>
            <textarea rows={2} maxLength={2_000} value={text} onChange={(e) => setText(e.target.value)} aria-label="Describe your money in a few sentences"
              placeholder="We are a small bakery with $40,000. Wages of $6,000 go out on the 1st. Keep it safe, we may buy an oven in spring." />
            <button className="btn">{text.trim() ? "Draft my treasury" : "Open the app"}</button>
          </div>
        </form>
        <footer className={css.foot}>
          <p>Ballast runs on the Pharos Atlantic testnet with play money. It has not been audited. Vault figures are information, not advice.</p>
          <nav><a className="link" href="https://github.com/MezonQuark47/ballast">Source</a><a className="link" href="/.well-known/agent-card.json">Agent card</a><a className="link" href="#top">Back to the surface</a></nav>
        </footer>
      </div>
    </section>
  );
}
