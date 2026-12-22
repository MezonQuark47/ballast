"use client";
import { useState } from "react";
import type { PublicClient } from "viem";
import { onDemand, type Facts } from "@/lib/facts";
import { longDay, shortName, whole } from "@/lib/format";
import { planWithdrawal } from "@/lib/planner";
import { toUnits } from "@/lib/rules";
import css from "./Money.module.css";
import { mintCall, withdrawCall, type Sign } from "./useSign";

const START = 10_000_000_000n;

/** Money in and out. Taking some out also brings back what is missing, in the same transaction. */
export function Money({ facts, client, sign, busy, onPut }: { facts: Facts; client: PublicClient; sign: Sign; busy: boolean; onPut: () => void }) {
  const [text, setText] = useState("");
  const amount = toUnits(text);
  const reach = facts.vaults.reduce((s, v) => s + onDemand(v), facts.cash);
  // Rounded down to the cent, because every vault may round its part down by a hair.
  const all = reach > 10_010n ? ((reach - 10n) / 10_000n) * 10_000n : 0n;
  const pulls = amount === null ? null : planWithdrawal(facts, amount);
  const next = facts.exits.find((e) => e.payday !== null && e.state === "waiting")?.payday;

  const take = async (sum: bigint) => {
    const steps = planWithdrawal(facts, sum);
    if (steps && await sign(`${whole(sum)} is in your wallet.`, () => withdrawCall(client, facts, sum, steps))) setText("");
  };
  const put = async () => {
    if (!await sign(`${whole(amount ?? START)} of play money is in.`, () => mintCall(facts.address, amount ?? START))) return;
    setText("");
    onPut();
  };

  return (
    <div className={css.money}>
      <div className={css.row}>
        <label><span className="hidden">Amount in dollars</span>$<input inputMode="decimal" value={text} placeholder="10,000" size={8} onChange={(e) => setText(e.target.value)} /></label>
        <button className="btn small" disabled={busy || (text !== "" && amount === null)} onClick={put}>Put in play money</button>
        {all > 0n && <button className="btn small" disabled={busy || !pulls} onClick={() => take(amount!)}>Take out</button>}
      </div>
      <p>
        {amount !== null && !pulls ? `Only ${whole(reach)} can leave today.${next ? ` The next payday is ${longDay(next)}.` : ""}`
          : pulls?.length ? `Taking this out first brings back ${pulls.map((s) => `${whole("amount" in s ? s.amount : 0n)} from ${shortName(facts.vaults.find((v) => "vault" in s && v.address === s.vault)?.name ?? "")}`).join(" and ")}, all in one transaction.`
            : all > 0n ? <button className="link" disabled={busy} onClick={() => take(all)}>Take out everything that can leave today, {whole(all)}</button>
              : "The play money is made on the spot. It is worth nothing anywhere else."}
      </p>
    </div>
  );
}
