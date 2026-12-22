import Link from "next/link";
import css from "./Hero.module.css";

/** What is left when there is no page to show: the letters, still upright, and a way back. */
export function Adrift({ title, text, children }: { title: string; text: string; children?: React.ReactNode }) {
  return (
    <main className={css.view} data-dive="0 0" suppressHydrationWarning>
      <div className={css.text}>
        <h1>{title}</h1>
        <p>{text}</p>
        <div className={css.actions}>
          {children}
          <Link href="/" className={children ? "link" : "btn"}>To the front page</Link>
        </div>
      </div>
    </main>
  );
}
