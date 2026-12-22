import { chainById } from "@/lib/chains";
import { deployment } from "@/lib/deployment";
import type { Facts } from "@/lib/facts";
import { longDay } from "@/lib/format";
import type { Decision } from "@/lib/treasury";
import { moveText } from "@/lib/words";
import css from "./Log.module.css";

export const explorer = chainById(deployment.chainId).blockExplorers.default.url;

/** What was decided, when, by whom and why, newest first. */
export function Log({ facts, decisions, none, children }: { facts: Facts; decisions: Decision[]; none: string; children?: React.ReactNode }) {
  return (
    <div className={css.log}>
      <div className={css.head}><h2>The log</h2>{children}</div>
      {decisions.length > 0 ? (
        <ol>
          {decisions.map((d) => (
            <li key={d.id}>
              <time dateTime={new Date(d.time * 1000).toISOString()}>{longDay(d.time)}</time>
              <div>
                <p>{d.reason ?? "The reason could not be read just now."}</p>
                <ul>{d.moves.map((m, i) => <li key={i}>{moveText(m, facts)}</li>)}{!d.moves.length && <li>{d.byAgent ? "Moved nothing" : "Changed the rules"}</li>}</ul>
              </div>
              <span>{d.byAgent ? "The agent" : "The owner"}{d.hash && <a className="link" href={`${explorer}/tx/${d.hash}`}>See the transaction</a>}</span>
            </li>
          ))}
        </ol>
      ) : <p className={css.none}>{none}</p>}
    </div>
  );
}
