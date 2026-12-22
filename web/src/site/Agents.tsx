import { checkAnswer, treasuryAnswer } from "@/lib/answers";
import { offer } from "@/lib/draft";
import type { Facts } from "@/lib/facts";
import css from "./Agents.module.css";
import { Buoy } from "./Buoy";
import { Calls } from "./Calls";

/** How other software reaches Ballast. The answers shown are the endpoint's own, worked out from the demo treasury. */
export function Agents({ facts }: { facts: Facts }) {
  const moves = [{ do: "deposit", vault: "v1", usd: 40_000 }];
  const json = (x: unknown) => JSON.stringify(x, null, 2);
  return (
    <section id="agents" className={css.agents} data-dive="2.8 3" data-early="" suppressHydrationWarning>
      <div className={css.text}>
        <Buoy>Your agent can ask ours.</Buoy>
        <p>Ballast speaks MCP. Another agent can look at any treasury, try a plan against the owner&apos;s limits, and get back a transaction that is ready to sign. It is never given a key, and the contract still has the last word.</p>
        <p>There is an <a className="link" href="/.well-known/agent-card.json">ERC-8004 agent card</a> too, so registries can find it.</p>
      </div>
      <Calls calls={[
        { name: "list_vaults", input: "{}", output: json(offer(facts)) },
        { name: "get_treasury", input: json({ treasury: facts.address }), output: json(treasuryAnswer(facts)) },
        { name: "check_plan", input: json({ treasury: facts.address, moves }), output: json(checkAnswer(facts, moves)) },
      ]} />
    </section>
  );
}
