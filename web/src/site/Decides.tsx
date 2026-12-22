import type { Facts } from "@/lib/facts";
import type { Decision } from "@/lib/treasury";
import { Buoy } from "./Buoy";
import css from "./Decides.module.css";
import { Ladder } from "./Ladder";
import { Log } from "./Log";
import { Paper } from "./Paper";

/** The sheet with the owner's words, the bills ahead and what the agent decided. */
export function Decides({ facts, decisions, live }: { facts: Facts; decisions: Decision[]; live: boolean }) {
  return (
    <Paper id="decides">
      <div className={css.rose} aria-hidden="true" />
      <Buoy className={css.title}>Every move starts with something you wrote.</Buoy>

      <div className={css.top}>
        <figure className={css.mandate}>
          <blockquote>{facts.mandate}</blockquote>
          <figcaption>The demo company&apos;s instructions{live ? `, version ${facts.mandateVersion}, as they stand on chain` : ""}. Only the owner can change them.</figcaption>
        </figure>
        <div className={css.how}>
          <p><b>Code goes first.</b> Bills that are due get paid, cash is topped up, and a vault that lost value is left. No model is asked about any of that.</p>
          <p><b>Then the model thinks.</b> It reads your words next to the numbers, tries a plan against your limits and changes it until it holds.</p>
          <p><b>It has to say why.</b> The reason goes on chain in the same transaction as the moves. If the contract refuses one of them, none of them happen.</p>
        </div>
      </div>

      <Ladder facts={facts} />

      <Log facts={facts} decisions={decisions} none={live ? "The agent has not decided anything here yet." : "The testnet did not answer just now, so there is no log to show. Try again in a minute."} />
    </Paper>
  );
}
