"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Address, PublicClient } from "viem";
import { useConnection, usePublicClient } from "wagmi";
import { factoryAbi } from "@/lib/abi";
import { atlantic } from "@/lib/chains";
import { deployment, hostedAgent } from "@/lib/deployment";
import { onDemand, totalOf, type Facts } from "@/lib/facts";
import { short, whole } from "@/lib/format";
import { readDecisions, readTreasury, type Decision, type TreasuryState } from "@/lib/treasury";
import { WORDS } from "@/site/Dawn";
import { explorer } from "@/site/Log";
import { Stacks } from "@/site/Stacks";
import css from "./Desk.module.css";
import { Money } from "./Money";
import { Opening } from "./Opening";
import { Sheet } from "./Sheet";
import { Talk, type Treasurer } from "./Talk";
import { useAside } from "./useAside";
import { useSign, type Said } from "./useSign";
import { Wallet } from "./Wallet";

/** A dollar amount that runs to its new value. */
function Count({ value }: { value: bigint }) {
  const to = Number(value) / 1e6;
  const [shown, setShown] = useState(to);
  const at = useRef(to);
  useEffect(() => {
    const from = at.current, began = performance.now();
    if (Math.round(from) === Math.round(to)) return;
    let frame = requestAnimationFrame(function tick(now) {
      const t = Math.min(1, (now - began) / 1_100);
      at.current = from + (to - from) * (1 - (1 - t) ** 4);
      setShown(at.current);
      if (t < 1) frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [to]);
  return <>${Math.round(shown).toLocaleString("en-US")}</>;
}

export function Desk({ demo }: { demo: { live: boolean; facts: TreasuryState | Facts; decisions: Decision[] } }) {
  const account = useConnection();
  const publicClient = usePublicClient({ chainId: atlantic.id }) as PublicClient | undefined;
  const queries = useQueryClient();
  const [chosen, setChosen] = useState<Address | null>(null);
  /** The words a new treasury starts from. Null while one is only being looked at. */
  const [opening, setOpening] = useState<string | null>(null);
  const aside = useAside();
  const treasurer = useRef<Treasurer>(null);

  const mine = useQuery({
    queryKey: ["mine", account.address], enabled: Boolean(publicClient && account.address),
    queryFn: async () => [...await publicClient!.readContract({ address: deployment.factory, abi: factoryAbi, functionName: "createdBy", args: [account.address!] })].reverse(),
  });
  const own = account.address ? mine.data ?? [] : [];
  const shown = chosen ?? own[0] ?? deployment.demo ?? null;
  const isDemo = shown !== null && shown === deployment.demo;
  const treasury = useQuery({
    queryKey: ["treasury", shown], enabled: Boolean(publicClient && shown && (!account.address || !mine.isPending)), refetchInterval: 20_000,
    queryFn: async () => {
      const [facts, decisions] = await Promise.all([readTreasury(publicClient!, deployment, shown!), readDecisions(publicClient!, shown!, 12)]);
      return { facts, decisions };
    },
  });

  const settled = useCallback(() => Promise.all([queries.invalidateQueries({ queryKey: ["treasury"] }), queries.invalidateQueries({ queryKey: ["mine"] }), queries.invalidateQueries({ queryKey: ["balance"] })]), [queries]);
  const { sign, said, busy, ready, clear } = useSign(settled);

  useEffect(() => {
    // Words from the front page, or a link straight to the form.
    const t = setTimeout(() => {
      let words: string | null = null;
      try {
        words = sessionStorage.getItem(WORDS);
        sessionStorage.removeItem(WORDS);
      } catch { /* storage is off */ }
      if (words !== null || window.location.hash === "#open") setOpening(words ?? "");
      if (window.location.hash === "#open") window.history.replaceState(null, "", window.location.pathname);
    }, 0);
    return () => clearTimeout(t);
  }, []);
  const show = (address: Address | null) => { setChosen(address); setOpening(null); window.scrollTo(0, 0); };
  const open = () => { setOpening(""); window.scrollTo(0, 0); };

  // The server read the demo treasury a moment ago. Without that, an example fills in until the chain answers, and says so.
  const read = treasury.data ?? (isDemo && demo.live ? { facts: { earned: {}, ...demo.facts }, decisions: demo.decisions } : null);
  const facts: TreasuryState = read?.facts ?? { earned: {}, ...demo.facts }, decisions = read?.decisions ?? [];
  const connected = Boolean(account.address && ready && account.chainId === atlantic.id);
  const owner = connected && Boolean(read) && account.address!.toLowerCase() === facts.owner.toLowerCase();
  // Whether the treasurer can talk here, and come over at once, depends on what the site itself runs with.
  const duty = useQuery({
    queryKey: ["duty", facts.address], staleTime: Infinity,
    queryFn: async () => await (await fetch(`/api/duty?treasury=${facts.address}`)).json() as { talks: boolean; comes: boolean },
  }).data;
  const wakes = Boolean(duty?.comes) && facts.agent.toLowerCase() === hostedAgent?.toLowerCase();
  // Rounding in the vaults can leave less than a cent behind.
  const total = totalOf(facts), empty = total < 10_000n, back = facts.vaults.reduce((s, v) => s + onDemand(v), facts.cash);
  const earned = Object.values(facts.earned).reduce<bigint>((s, e) => s + (e ?? 0n), 0n);

  return (
    <main>
      {opening !== null ? (
        <Opening offered={demo.facts} live={demo.live || Boolean(read)} words={opening} connected={connected} busy={busy} sign={sign} onOpen={show} onLeave={() => show(null)} />
      ) : (
        <>
          <section className={css.deck} data-dive="1 1" suppressHydrationWarning>
            <div className={css.water}>
              <Stacks facts={facts} tight />
              <div className={css.top}><Wallet /></div>
              <div className={css.sum}>
                <h1>
                  {!read ? (treasury.isError ? "An example. The testnet does not answer" : "Reading the chain")
                    : own.length > 1 || (own.length > 0 && deployment.demo) ? (
                      <select aria-label="Treasury" value={shown ?? ""} onChange={(e) => (e.target.value === "new" ? open() : show(e.target.value as Address))}>
                        {own.map((a) => <option key={a} value={a}>Your treasury {short(a)}</option>)}
                        {deployment.demo && !own.includes(deployment.demo) && <option value={deployment.demo}>The demo treasury</option>}
                        <option value="new">Open another treasury…</option>
                      </select>
                    ) : isDemo ? "The demo treasury" : `Treasury ${short(facts.address)}`}
                </h1>
                <p className={css.total} style={{ "--chars": whole(total).length } as React.CSSProperties}><Count value={total} /></p>
                <p className={css.fine}>
                  {empty ? "It is empty. Put some play money in to begin." : `${whole(back)} of it can be back today.${earned > 1_000_000n ? ` The vaults have earned ${whole(earned)} so far.` : ""}`}
                </p>
                {owner && publicClient ? <Money facts={facts} client={publicClient} sign={sign} busy={busy} onPut={() => treasurer.current?.look()} />
                  : treasury.isError && !read ? <button className="btn" onClick={() => treasury.refetch()}>Try again</button>
                    : <button className="btn" onClick={open}>Open your own</button>}
              </div>
              <a href="#rules" className={`link ${css.down}`}>Bills, limits and the log</a>
            </div>
            <aside ref={aside} className={`sheet ${css.panel}`}>
              <Talk key={facts.address} ref={treasurer} facts={facts} decisions={decisions} asleep={!read} owner={owner} talks={Boolean(duty?.talks)} wakes={wakes} sign={sign} busy={busy} refresh={settled}>
                {!read && treasury.isError && <p>These numbers are an example. The treasurer answers here as soon as the testnet does.</p>}
                {read && empty && <p>Nothing to look after yet. {wakes ? "As soon as you put money in" : "Once there is money in here"}, it reads your instructions, decides what to do and writes down why.</p>}
              </Talk>
            </aside>
          </section>
          <Sheet key={facts.address} facts={facts} decisions={decisions} owner={owner} busy={busy} sign={sign} client={publicClient} wakes={wakes} onSigned={() => treasurer.current?.look()} />
        </>
      )}
      {said && <Toast said={said} clear={clear} />}
    </main>
  );
}

/** What the wallet and the chain are doing with the last signature. */
function Toast({ said, clear }: { said: Said; clear: () => void }) {
  useEffect(() => {
    if (said.tone === "wait") return;
    const t = setTimeout(clear, said.tone === "good" ? 6_000 : 12_000);
    return () => clearTimeout(t);
  }, [said, clear]);
  return (
    <div className={css.toast} data-tone={said.tone} role="status">
      <i aria-hidden="true" /><span>{said.text}</span>
      {said.hash && <a className="link" href={`${explorer}/tx/${said.hash}`}>See it</a>}
      {said.tone !== "wait" && <button aria-label="Close" onClick={clear}>×</button>}
    </div>
  );
}
