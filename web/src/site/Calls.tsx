"use client";
import { useEffect, useRef, useState } from "react";
import css from "./Agents.module.css";

type Call = { name: string; input: string; output: string };
const command = (site: string) => `claude mcp add --transport http ballast ${site}/api/mcp`;

export function Calls({ calls }: { calls: Call[] }) {
  const [at, setAt] = useState(calls.length - 1);
  const [site, setSite] = useState("https://…");
  const [copied, setCopied] = useState(false);
  const out = useRef<HTMLPreElement>(null);
  useEffect(() => { const t = setTimeout(() => setSite(window.location.origin), 0); return () => clearTimeout(t); }, []);
  const copy = async () => {
    await navigator.clipboard.writeText(command(site)).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1_600);
  };
  const call = calls[at];
  return (
    <div className={`${css.panel} rise`}>
      <div className={css.add}><code>{command(site)}</code><button className="link" onClick={copy}>{copied ? "Copied" : "Copy"}</button></div>
      <div className={css.tabs} role="tablist" aria-label="Example calls">
        {calls.map((c, i) => <button key={c.name} role="tab" aria-selected={i === at} onClick={() => { setAt(i); out.current?.scrollTo(0, 0); }}>{c.name}</button>)}
      </div>
      <pre ref={out} data-lenis-prevent="" tabIndex={0} aria-label={`Answer of ${call.name}`}><span>{call.input}</span>{"\n\n"}{call.output}</pre>
    </div>
  );
}
