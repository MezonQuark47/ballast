// One visit of the agent to a treasury: read it, see what has to happen, think when something is new, and send it all as one decision.
import {
  encodeFunctionData, zeroHash,
  type Account, type Address, type Chain, type Hex, type PublicClient, type Transport, type WalletClient,
} from "viem";
import { treasuryAbi } from "./abi.ts";
import { describe } from "./brief.ts";
import { apply, situation, totalOf, type Action } from "./facts.ts";
import { readHistory } from "./history.ts";
import { plan, type Step } from "./planner.ts";
import { explain } from "./refusal.ts";
import { plainReason, type Report, type Think, type Usage } from "./treasurer.ts";
import { actCall, lastDecision, readDecisions, readTreasury, toCalls, withBuffer, type Deployment } from "./treasury.ts";

const HOUR = 3_600;

export type Agent = {
  client: PublicClient;
  deployment: Deployment;
  /** Without a wallet nothing is sent. */
  wallet: WalletClient<Transport, Chain, Account> | null;
  /** Without a model only the rules are at work. */
  think: Think | null;
  report: Report;
  /** Called before each thought, so the caller can keep count. */
  onThink?: () => void;
  /** A calm treasury is looked at again after this many hours. */
  reviewHours?: number;
  /** Between two thoughts about one treasury. Protective steps never wait. */
  restHours?: number;
  /** Treasuries below this many dollars get the rules only. */
  minThink?: number;
};

export type Visit = { outcome: "quiet" | "sent" | "planned"; by: "model" | "rules"; reason: string; moves: string[]; hash?: Hex; usage?: Usage };

const quiet: Visit = { outcome: "quiet", by: "rules", reason: "", moves: [] };

export async function visit(agent: Agent, address: Address): Promise<Visit> {
  const { client, deployment, wallet, think, report } = agent;
  const [state, last] = await Promise.all([readTreasury(client, deployment, address), lastDecision(client, address)]);
  const from = state.agent;
  const usd = (v: bigint) => `$${(Number(v) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  report(`Block ${state.block}: ${usd(totalOf(state))} in all, ${usd(state.cash)} in cash, ${state.vaults.length} vaults, ${state.bills.length} bill${state.bills.length === 1 ? "" : "s"}`);

  /** The whole decision as one call, tried against the live chain. Gives its gas, or throws. */
  const build = async (actions: Action[], reason: string, thought = false, extra: Hex[] = []) => {
    // Without a fingerprint, the next visit counts as new. So a model that was away gets to think about it later.
    const seen = thought ? situation(apply(state, actions).facts) : zeroHash;
    const call = actCall(state, seen, reason, [...extra, ...await toCalls(client, state, actions)]);
    return { call, gas: await client.estimateContractGas({ ...call, account: from }) };
  };

  /** Leaves out steps the chain refuses right now, so one stuck vault does not hold up the rest. */
  const working = async (steps: Step[]): Promise<Step[]> => {
    if (!steps.length || await build(steps, "Trial.").then(() => true, () => false)) return steps;
    const good: Step[] = [];
    for (const s of steps) {
      if (apply(state, [...good, s]).problems.length) continue; // it needed a step that was left out
      try {
        await build([...good, s], "Trial.");
        good.push(s);
      } catch (e) {
        report(`${describe(state, s)} does not work now. ${explain(e)}`);
      }
    }
    return good;
  };

  let p = plan(state);
  const must = await working(p.must);
  if (must.length < p.must.length) p = { ...p, must, after: apply(state, must).facts };
  for (const n of p.notes) report(`${n.name}: ${n.text}`);

  const age = last ? (state.now - last.time) / HOUR : Infinity;
  const sameMandate = last?.mandate === state.mandateVersion;
  const isNew = !sameMandate || last?.situation !== situation(state) || age >= (agent.reviewHours ?? 24);
  const rested = !sameMandate || !last?.byAgent || age >= (agent.restHours ?? 2);
  const worthIt = totalOf(state) >= BigInt(agent.minThink ?? 100) * 1_000_000n;

  let chosen: { by: Visit["by"]; actions: Action[]; reason: string; usage?: Usage } | null = null;
  if (think && worthIt && rested && (p.must.length || isNew)) {
    report(p.must.length ? "Something has to be done. Thinking" : "Something is new. Thinking");
    agent.onThink?.();
    try {
      const recent = await readDecisions(client, address, 3);
      const o = await think(state, p, recent, {
        report,
        look: (vault) => readHistory(client, deployment.usdc, state.vaults.find((v) => v.address === vault)!),
        rehearse: (actions, reason) => build([...p.must, ...actions], reason, true).then(() => null, explain),
      });
      chosen = { by: "model", actions: [...p.must, ...o.actions], reason: o.reason, usage: o.usage };
    } catch (e) {
      report(`The model did not decide: ${e instanceof Error ? e.message.split("\n")[0] : e}`);
    }
  }
  if (!chosen) {
    // Written wishes need judgement. Without the model, only the protective steps run.
    const steps = state.mandate || !rested || !p.may.length ? p.must : await working([...p.must, ...p.may]);
    if (steps.length) chosen = { by: "rules", actions: steps, reason: plainReason(state, steps) };
  }

  const record: Hex[] = p.checkpoint ? [encodeFunctionData({ abi: treasuryAbi, functionName: "checkpoint" })] : [];
  if (!chosen) {
    report(!think && state.mandate && p.may.length ? "Nothing has to be done. The spare cash waits, because the owner's instructions need the model"
      : think && isNew && !rested ? "Something is new, but the last decision is still fresh. It thinks about it later" : "Nothing to do");
    if (record.length && wallet) await send(agent, { address, abi: treasuryAbi, functionName: "checkpoint" } as const, 0n);
    return quiet;
  }

  const moves = chosen.actions.map((a) => describe(state, a));
  for (const m of moves) report(m);
  report(`Reason: ${chosen.reason}`);
  const result = { by: chosen.by, reason: chosen.reason, moves, usage: chosen.usage };
  if (!wallet) return { ...result, outcome: "planned" };
  const { call, gas } = await build(chosen.actions, chosen.reason, chosen.by === "model", record);
  return { ...result, outcome: "sent", hash: await send(agent, call, gas) };
}

/** A visit that somebody follows on the page. The reason and the hash come with the last event. */
export async function visitAloud(agent: Agent, address: Address, send: (event: object) => void): Promise<Visit> {
  const report: Report = (text) => {
    agent.report(text);
    if (!/^(Reason|Sent): /.test(text)) send({ type: "step", text });
  };
  const v = await visit({ ...agent, report }, address);
  send({ type: "done", outcome: v.outcome, reason: v.reason, moves: v.moves, hash: v.hash ?? null });
  return v;
}

/** Sends a call and waits until it is on chain. Without a known gas it is estimated here, which also tries the call once more. */
export async function send({ client, wallet, report }: Pick<Agent, "client" | "wallet" | "report">, call: Parameters<PublicClient["estimateContractGas"]>[0], known: bigint): Promise<Hex> {
  const account = wallet!.account;
  const gas = withBuffer(known || await client.estimateContractGas({ ...call, account }));
  const hash = await wallet!.writeContract({ ...call, account, chain: wallet!.chain, gas } as Parameters<NonNullable<typeof wallet>["writeContract"]>[0]);
  const { status } = await client.waitForTransactionReceipt({ hash });
  if (status !== "success") throw new Error(`The transaction failed: ${hash}`);
  report(`Sent: ${hash}`);
  return hash;
}
