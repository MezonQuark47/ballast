"use client";
import { useMemo, useState } from "react";
import { encodeFunctionData, isAddress, zeroAddress, type Address, type PublicClient } from "viem";
import { treasuryAbi } from "@/lib/abi";
import { describe } from "@/lib/brief";
import { hostedAgent } from "@/lib/deployment";
import type { Facts } from "@/lib/facts";
import { short, shortName, whole } from "@/lib/format";
import { plan } from "@/lib/planner";
import { change, rulesOf, type Rules } from "@/lib/rules";
import { MOVE_KINDS, readMoves, type Decision, type TreasuryState } from "@/lib/treasury";
import { moveText } from "@/lib/words";
import { Ladder } from "@/site/Ladder";
import { Log, explorer } from "@/site/Log";
import { Paper } from "@/site/Paper";
import { BillList, LimitList, Mandate, VaultList } from "./Fields";
import css from "./Sheet.module.css";
import { ownerCall, sharesCall, type Sign } from "./useSign";

async function saveCsv(client: PublicClient, f: Facts) {
  const cell = (s: string) => `"${s.replaceAll('"', '""')}"`;
  const rows = (await readMoves(client, f.address, 500)).map((m) => [
    new Date(m.time * 1000).toISOString(), m.byAgent ? "agent" : "owner", MOVE_KINDS[m.kind], (Number(m.amount) / 1e6).toFixed(6), m.target, cell(moveText(m, f)),
  ]);
  const text = [["time", "by", "kind", "usdc", "address", "what"], ...rows].map((r) => r.join(",")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  a.download = `ballast-${f.address.slice(0, 8)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** The part on paper: what is coming, the owner's rules, and the record. All edits go out as one signed decision. */
export function Sheet({ facts, decisions, owner, busy, sign, client, wakes, onSigned }: {
  facts: TreasuryState; decisions: Decision[]; owner: boolean; busy: boolean; sign: Sign; client: PublicClient | undefined; wakes: boolean; onSigned: () => void;
}) {
  const [edits, setEdits] = useState<Rules | null>(null);
  const rules = edits ?? rulesOf(facts);
  const c = useMemo(() => change(facts, edits ?? rulesOf(facts)), [facts, edits]);
  // What the new rules would make the agent do that it would not do anyway.
  const then = useMemo(() => {
    if (!edits || c.problems.length) return [];
    const now = new Set(plan(facts).must.map((s) => describe(facts, s)));
    const names = (t: string) => facts.vaults.reduce((s, v) => s.replaceAll(v.name, shortName(v.name)), t);
    return plan(c.after).must.map((s) => describe(c.after, s)).filter((t) => !now.has(t)).map(names);
  }, [facts, edits, c]);
  const form = { rules, set: setEdits, after: c.after, locked: !owner };
  const send = async () => {
    const reason = `The owner changed the rules. ${c.lines.join(". ")}.`.slice(0, 900);
    if (!await sign(`The new rules are on chain.${wakes ? " The agent is reading them now." : ""}`, () => ownerCall(facts, reason, c.calls))) return;
    setEdits(null);
    onSigned();
  };
  const pending = edits !== null && (c.lines.length > 0 || c.problems.length > 0);

  return (
    <Paper id="rules">
      <Ladder facts={c.after} />
      <div className={css.bills}><h2>Bills</h2><BillList {...form} base={facts} /></div>
      <div className={css.two}>
        <div><h2>{owner ? "What you told it" : "What the owner told it"}</h2><Mandate {...form} /></div>
        <div><h2>Limits it cannot cross</h2><LimitList {...form} /></div>
      </div>
      <div className={css.vaults}><h2>Where it may put the money</h2><VaultList {...form} earned={facts.earned} /></div>
      <Log facts={facts} decisions={decisions} none="Nothing has been decided here yet.">
        {client && decisions.length > 0 && <button className="link" onClick={() => void saveCsv(client, facts)}>Save every move as CSV</button>}
      </Log>
      <Crew facts={facts} owner={owner} busy={busy} sign={sign} client={client} />

      {pending && (
        <div className={css.pending} role="region" aria-label="Changes not signed yet">
          <div>
            {c.problems.length > 0
              ? <ul>{c.problems.map((p) => <li key={p}>{p}</li>)}</ul>
              : <><ul>{c.lines.map((l) => <li key={l}>{l}</li>)}</ul>{then.length > 0 && <p>The agent would then {then.map((t) => t[0].toLowerCase() + t.slice(1)).join(" and ")}.</p>}</>}
          </div>
          <button className="link" onClick={() => setEdits(null)}>Undo</button>
          <button className="btn small" disabled={busy || c.problems.length > 0} onClick={send}>Sign {c.lines.length > 1 ? `all ${c.lines.length} at once` : "it"}</button>
        </div>
      )}
    </Paper>
  );
}

/** Who works here, and how the owner can always leave. */
function Crew({ facts: f, owner, busy, sign, client }: { facts: Facts; owner: boolean; busy: boolean; sign: Sign; client: PublicClient | undefined }) {
  const [other, setOther] = useState("");
  const off = f.agent === zeroAddress, ours = f.agent.toLowerCase() === hostedAgent?.toLowerCase();
  const set = (agent: Address, done: string, reason: string) => sign(done, () => ownerCall(f, reason, [encodeFunctionData({ abi: treasuryAbi, functionName: "setAgent", args: [agent] })]));
  const held = f.vaults.filter((v) => v.held > 0n || !v.ok);
  return (
    <div className={css.two}>
      <div className={css.crew}>
        <h2>Who works here</h2>
        <p>{off ? "Nobody. The owner makes every move." : `${ours ? "The Ballast agent" : `The owner's own agent, ${short(f.agent)}`}. It can move money between the vaults above and pay the bills above. It cannot take money out, and today it may lose at most ${whole(f.costLeft)} more to fees and rounding.`}</p>
        {owner && !off && <button className="link" disabled={busy} onClick={() => set(zeroAddress, "The agent is off.", "The owner switched the agent off.")}>Switch it off</button>}
        {owner && !ours && hostedAgent && <button className={off ? "btn small" : "link"} disabled={busy} onClick={() => set(hostedAgent!, "The agent is on.", "The owner switched the agent on.")}>Let the Ballast agent work here</button>}
        {owner && (
          <details>
            <summary>Use an agent of your own</summary>
            <div className={css.own}>
              <input value={other} placeholder="0x…" spellCheck={false} aria-label="Address of your agent" onChange={(e) => setOther(e.target.value.trim())} />
              <button className="btn small" disabled={busy || !isAddress(other)} onClick={() => set(other as Address, "Your agent works here now.", "The owner chose another agent.")}>Use it</button>
            </div>
          </details>
        )}
      </div>
      <div className={css.crew}>
        <h2>Leaving</h2>
        <p>{owner ? "You can take your cash out whenever you like, at the top of this page." : "Only the owner can take money out, whenever they like."} If a vault cannot pay, the owner can have the vault shares instead, so nothing is ever locked in here.</p>
        {owner && client && held.length > 0 && (
          <details>
            <summary>Take vault shares</summary>
            <ul className={css.shares}>{held.map((v) => (
              <li key={v.address}><span>{shortName(v.name)}, {whole(v.held)}</span><button className="link" disabled={busy} onClick={() => sign(`The ${shortName(v.name)} shares are in your wallet.`, () => sharesCall(client, f, v.address))}>Send me the shares</button></li>
            ))}</ul>
          </details>
        )}
        <p><a className="link" href={`${explorer}/address/${f.address}`}>See the contract on Pharosscan</a></p>
      </div>
    </div>
  );
}
