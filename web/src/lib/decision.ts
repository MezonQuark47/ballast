// A decision made outside this program, for example by another agent over MCP. It gets the same checks as one of our own.
import type { Address, PublicClient } from "viem";
import { describe } from "./brief.ts";
import { apply, situation, type Facts } from "./facts.ts";
import { plan } from "./planner.ts";
import { explain } from "./refusal.ts";
import { fit, tryMoves } from "./treasurer.ts";
import { actCall, toCalls } from "./treasury.ts";

/**
 * One transaction with the given moves, everything that has to happen now, and the reason, tried against the live chain.
 * `block` is the one the decision was based on. Throws in plain words when a limit or the chain says no.
 */
export async function prepare(client: PublicClient, f: Facts, from: Address, moves: unknown, reason: string, block = f.block) {
  const p = plan(f);
  const t = tryMoves(p.after, moves);
  if (t.problems.length) throw new Error(t.problems.join(" "));
  const actions = [...p.must, ...t.actions];
  const call = actCall({ address: f.address, block }, situation(apply(f, actions).facts), fit(reason), await toCalls(client, f, actions));
  const gas = await client.estimateContractGas({ ...call, account: from }).catch((e) => {
    throw new Error(explain(e));
  });
  return { call, gas, does: actions.map((a) => describe(f, a)) };
}
