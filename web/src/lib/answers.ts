// What other agents get to read. The MCP endpoint answers with this, and the front page shows the same.
import { describe, outcome, report } from "./brief.ts";
import type { Facts } from "./facts.ts";
import { plan } from "./planner.ts";
import { tryMoves } from "./treasurer.ts";

export function treasuryAnswer(f: Facts) {
  const p = plan(f);
  return {
    mandate: f.mandate, owner: f.owner, agent: f.agent, limits: f.limits, ...report(f),
    has_to_happen: p.must.map((s) => `${describe(f, s)}: ${s.why}`), remarks: p.notes, read_at_block: f.block,
  };
}

export function checkAnswer(f: Facts, moves: unknown) {
  const t = tryMoves(f, moves);
  return t.problems.length ? { works: false, problems: t.problems } : { works: true, before: outcome(f), after: outcome(t.facts) };
}
