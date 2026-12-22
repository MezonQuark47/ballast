"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import css from "./Nav.module.css";

/** The mark is a ball painted like the letters. Its heavy red half always ends up below. */
export const Mark = () => (
  <svg viewBox="0 0 40 40" aria-hidden="true">
    <clipPath id="ball"><circle cx="20" cy="20" r="19" /></clipPath>
    <g clipPath="url(#ball)"><rect width="40" height="40" fill="#fff0d9" /><rect y="23" width="40" height="17" fill="#ea3f23" /><rect y="21" width="40" height="3" fill="#1c2350" /></g>
  </svg>
);

export function Nav() {
  const front = usePathname() === "/";
  return (
    <header className={css.nav}>
      <Link href="/" className={css.mark} aria-label="Ballast, front page"><Mark />{!front && <span>Ballast</span>}</Link>
      {front && (
        <nav>
          <a href="#decides">How it decides</a>
          <a href="#limits">Limits</a>
          <a href="#mainnet">Mainnet today</a>
          <a href="#agents">For agents</a>
          <Link href="/treasury" className="btn small">Open the app</Link>
        </nav>
      )}
    </header>
  );
}
