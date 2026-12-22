"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  BaseError, ContractFunctionRevertedError, isAddress, parseUnits, zeroAddress,
  type Abi, type Address, type PublicClient,
} from "viem";
import { useConnect, useConnection, useConnectors, useDisconnect, usePublicClient, useSwitchChain, useWalletClient } from "wagmi";
import { factoryAbi, treasuryAbi, usdcAbi, vaultAbi } from "@/lib/abi";
import { atlantic } from "@/lib/chains";
import saved from "@/lib/deployment.json";
import { percent, short, usdc } from "@/lib/format";
import { plan, planWithdrawal } from "@/lib/planner";
import {
  MOVE_KINDS, nameOf, openArgs, readMoves, readTreasury, readYields, toCall, withBuffer,
  type Deployment, type Move, type TreasuryState,
} from "@/lib/treasury";
import { Orb } from "./Orb";

const deployment = "factory" in saved ? (saved as unknown as Deployment) : null;
/** The agent we run. Owners turn it on with a click and never handle a key. */
const hosted = deployment?.agent && deployment.agent !== zeroAddress ? deployment.agent : null;
const METAMASK = "io.metamask";

const errors: Record<string, string> = {
  OverVaultCap: "That would put the vault over its cap.",
  CashTooLow: "That would leave less cash than your reserve.",
  LossLimitHit: "This vault is past your loss limit, so deposits are blocked.",
  CostLimitHit: "That would cost more than the agent may lose in a day.",
  Slippage: "The vault's price moved. Check the plan and try again.",
  NotOwner: "Only the treasury's owner can do that.",
  NotOperator: "Only the owner or the agent can do that.",
};

function explain(e: unknown): string {
  if (e instanceof BaseError) {
    const revert = e.walk((x) => x instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError) {
      return errors[revert.data?.errorName ?? ""] ?? `The contract refused: ${revert.shortMessage}`;
    }
    return e.shortMessage;
  }
  return e instanceof Error ? e.message : "Something went wrong.";
}

const toBps = (s: string) => {
  const n = Number(s);
  return s.trim() !== "" && n >= 0 && n <= 100 ? Math.round(n * 100) : null;
};
const toUnits = (s: string) => (/^\d+(\.\d{1,6})?$/.test(s) && Number(s) > 0 ? parseUnits(s, 6) : null);
const shortName = (s: string) => s.replace(/^Demo | Vault$/g, "");

type Call = { address: Address; abi: Abi | readonly unknown[]; functionName: string; args: readonly unknown[] };
type Step = Call | (() => Promise<Call>);
type Run = (label: string, done: string, steps: Step[]) => Promise<void>;

export function Desk() {
  const account = useConnection();
  const switchChain = useSwitchChain();
  const disconnect = useDisconnect();
  const client = usePublicClient({ chainId: atlantic.id }) as PublicClient | undefined;
  const { data: wallet } = useWalletClient({ chainId: atlantic.id });
  const queries = useQueryClient();
  const [chosen, setChosen] = useState<Address | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null);

  const mine = useQuery({
    queryKey: ["mine", account.address],
    enabled: Boolean(client && account.address && deployment),
    queryFn: async () => [...await client!.readContract({
      address: deployment!.factory, abi: factoryAbi, functionName: "createdBy", args: [account.address!],
    })].reverse(),
  });
  const own = account.address ? mine.data ?? [] : [];
  const shown = chosen ?? own[0] ?? deployment?.demo ?? null;
  const settled = !account.address || !mine.isPending;

  const treasury = useQuery({
    queryKey: ["treasury", shown],
    enabled: Boolean(client && deployment && shown && settled),
    refetchInterval: 15_000,
    queryFn: async () => {
      const [state, moves] = await Promise.all([readTreasury(client!, deployment!, shown!), readMoves(client!, shown!)]);
      return { state, moves };
    },
  });
  const s = treasury.data?.state;
  const yields = useQuery({
    queryKey: ["yields", s?.vaults.map((v) => v.address)],
    enabled: Boolean(s),
    staleTime: 300_000,
    queryFn: () => readYields(client!, s!.vaults.map((v) => v.address)),
  });

  const run: Run = async (label, done, steps) => {
    if (!wallet || !client || busy) return;
    setSaid(null);
    try {
      for (const [i, step] of steps.entries()) {
        setBusy(steps.length > 1 ? `${label} (${i + 1} of ${steps.length})` : label);
        const call = { ...(typeof step === "function" ? await step() : step), account: wallet.account } as Parameters<typeof wallet.writeContract>[0];
        const gas = withBuffer(await client.estimateContractGas(call as Parameters<typeof client.estimateContractGas>[0]));
        const hash = await wallet.writeContract({ ...call, gas } as typeof call);
        const { status } = await client.waitForTransactionReceipt({ hash });
        if (status !== "success") throw new Error("The transaction failed on chain. Nothing moved in that step.");
      }
      setSaid({ text: done });
    } catch (e) {
      setSaid({ text: explain(e), bad: true });
    } finally {
      setBusy(null);
      await Promise.all([queries.invalidateQueries({ queryKey: ["treasury"] }), queries.invalidateQueries({ queryKey: ["mine"] })]);
    }
  };

  const open = () => run("Opening your treasury", hosted ? "Your treasury is open and the agent is on. Add play money to see it work." : "Your treasury is open.", [{
    address: deployment!.factory, abi: factoryAbi, functionName: "create",
    args: openArgs(deployment!, hosted ?? zeroAddress),
  }]).then(() => setChosen(null));

  const total = s ? plan(s).total : 0n;
  const earned = s?.vaults.reduce((sum, v) => sum + (v.earned ?? 0n), 0n) ?? 0n;
  const cashShare = s && total > 0n ? Number(s.cash) / Number(total) : 1;

  const wrongChain = Boolean(account.address) && account.chainId !== atlantic.id;
  const isDemo = Boolean(shown) && !own.includes(shown!);
  const canAct = Boolean(s && wallet && !wrongChain && account.address?.toLowerCase() === s.owner.toLowerCase());

  return (
    <main>
      <div className="overview">
        <div className="frame"><Orb level={Math.min(1, cashShare / 0.5)} label="A glass sphere. The liquid stands for the treasury's cash, the steel for money in vaults." /></div>
        <div className="sum">
          <h1>{s ? usdc(total) : deployment ? "Reading…" : "Not launched yet"}</h1>
          {s && <p>{earned >= 0n ? "Earned" : "Down"} {usdc(earned < 0n ? -earned : earned)} since it opened</p>}
          {s && total > 0n && (
            <div className="split">
              <div className="split-bar">
                {s.vaults.filter((v) => v.held > 10_000n).map((v) => <i key={v.address} style={{ flexGrow: Number(v.held) }} />)}
                {s.cash > 10_000n && <i className="wet" style={{ flexGrow: Number(s.cash) }} />}
              </div>
              <p><span className="dot" /> {usdc(total - s.cash)} in vaults <span className="dot wet" /> {usdc(s.cash)} in cash</p>
            </div>
          )}
        </div>
      </div>

      <div className="sheet">
        <div className="strip">
          {!deployment ? <p>The new contracts are not on the Pharos Atlantic testnet yet. The live vault figures on the front page already work.</p>
            : wrongChain ? (
              <>
                <p>{account.connector?.name ?? "Your wallet"} is on another network. Ballast runs on Pharos Atlantic.</p>
                <button className="btn" onClick={() => switchChain.mutate({ chainId: atlantic.id })}>Switch network</button>
              </>
            ) : account.address ? (
              <>
                {(own.length > 1 || (own.length > 0 && deployment.demo)) && (
                  <select aria-label="Treasury" value={shown ?? ""} onChange={(e) => setChosen(e.target.value as Address)}>
                    {own.map((a) => <option key={a} value={a}>Your treasury {short(a)}</option>)}
                    {deployment.demo && !own.includes(deployment.demo) && <option value={deployment.demo}>Demo treasury</option>}
                  </select>
                )}
                <p>{isDemo ? "This is the demo treasury. You can look, but only its owner can act." : "You own this treasury. It holds play money on a testnet."}</p>
                <button className={isDemo ? "btn" : "btn line"} disabled={Boolean(busy) || !wallet} onClick={open}>{own.length ? "Open another" : "Open your own"}</button>
              </>
            ) : <p>This is a live treasury on the Pharos testnet, with an agent and play money. Connect a wallet to open your own.</p>}
          {account.address ? <button className="link" onClick={() => { setChosen(null); disconnect.mutate({}); }}>Disconnect {short(account.address)}</button> : deployment && <Wallets />}
          {switchChain.error && <p role="alert">{explain(switchChain.error)}</p>}
        </div>
        {(busy || said) && <p className={said?.bad && !busy ? "said bad" : "said"} role="status">{busy ? `${busy}. Confirm it in your wallet, then give it a moment.` : said!.text}</p>}
        {treasury.isError && !treasury.data && (
          <div className="strip"><p role="alert">Pharos Atlantic did not answer.</p><button className="btn line" onClick={() => treasury.refetch()}>Try again</button></div>
        )}
        {s && deployment && (
          <Board key={s.address} s={s} moves={treasury.data!.moves} yields={yields.data ?? {}} d={deployment} client={client!} busy={Boolean(busy)} canAct={canAct} run={run} />
        )}
      </div>
    </main>
  );
}

function Wallets() {
  const connect = useConnect();
  const found = useConnectors();
  const wallets = [...found].sort((a, b) => Number(b.id === METAMASK) - Number(a.id === METAMASK));
  return (
    <>
      {wallets.map((w, i) => (
        <button key={w.uid} className={i ? "btn line" : "btn"} disabled={connect.isPending} onClick={() => connect.mutate({ connector: w, chainId: atlantic.id })}>{w.name}</button>
      ))}
      {!wallets.length && <span className="soft">No browser wallet found</span>}
      {connect.error && <p role="alert">{explain(connect.error)}</p>}
    </>
  );
}

function saveCsv(d: Deployment, address: Address, moves: Move[]) {
  const rows = moves.map((m) => [
    new Date(m.time * 1000).toISOString(), m.byAgent ? "agent" : "owner", MOVE_KINDS[m.kind],
    m.kind === 3 ? m.target : nameOf(d, m.target), (Number(m.amount) / 1e6).toFixed(6),
  ]);
  const text = [["time", "by", "move", "vault or receiver", "usdc"], ...rows].map((r) => r.join(",")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  a.download = `ballast-${address.slice(0, 8)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

function Board({ s, moves, yields, d, client, busy, canAct, run }: {
  s: TreasuryState; moves: Move[]; yields: Record<string, number | null>; d: Deployment; client: PublicClient;
  busy: boolean; canAct: boolean; run: Run;
}) {
  const p = plan(s);
  const t = { address: s.address, abi: treasuryAbi } as const;
  const missing = d.vaults.filter((v) => !s.vaults.some((x) => x.address.toLowerCase() === v.address.toLowerCase()));
  const off = busy || !canAct;
  const hasAgent = s.agent !== zeroAddress;

  const takeShares = (vault: Address, name: string) => run("Sending vault shares", `${name} shares are in your wallet.`, [async () => ({
    ...t, functionName: "withdraw",
    args: [vault, s.owner, await client.readContract({ address: vault, abi: vaultAbi, functionName: "balanceOf", args: [s.address] })],
  })]);

  return (
    <div className="cols">
      <div>
        <section>
          <h2>Where the money is</h2>
          <table>
            <thead><tr><th>Vault</th><th>Yield a year</th><th>Vault can pay now</th><th>Earned</th><th>Held</th></tr></thead>
            <tbody>
              <tr><th scope="row">Cash<small>At least {s.minCashBps / 100}% stays here</small></th><td>0%</td><td>{usdc(s.cash)}</td><td></td><td><b>{usdc(s.cash)}</b></td></tr>
              {s.vaults.map((v) => {
                const cap = (Number(p.total) * v.maxBps) / 10_000;
                const y = yields[v.address];
                return (
                  <tr key={v.address}>
                    <th scope="row">{v.name}<small>Cap {v.maxBps / 100}% of the treasury</small><span className="level"><i style={{ width: `${cap ? Math.min(100, (Number(v.held) / cap) * 100) : 0}%` }} /></span></th>
                    <td>{y == null ? "–" : percent(y)}</td>
                    <td>{usdc(v.reach)}</td>
                    <td className={v.earned !== null && v.earned < 0n ? "loss" : "gain"}>{v.earned === null ? "No price" : usdc(v.earned)}</td>
                    <td><b>{v.ok ? usdc(v.held) : "No price"}</b>{canAct && (v.held > 0n || !v.ok) && <small><button className="link" disabled={off} onClick={() => takeShares(v.address, v.name)}>Take the shares</button></small>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>

        <section>
          <div className="head"><h2>Log</h2>{moves.length > 0 && <button className="link" onClick={() => saveCsv(d, s.address, moves)}>Save as CSV</button>}</div>
          {moves.length ? (
            <table className="log">
              <thead><tr><th>When</th><th>Who</th><th>What</th><th>Amount</th></tr></thead>
              <tbody>{moves.slice(0, 15).map((m, i) => (
                <tr key={moves.length - i}>
                  <td>{new Date(m.time * 1000).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</td>
                  <td>{m.byAgent ? "Agent" : "Owner"}</td>
                  <td>{m.kind === 3 ? `Withdrawal to ${short(m.target)}` : `${MOVE_KINDS[m.kind]}, ${nameOf(d, m.target)}`}</td>
                  <td>{usdc(m.amount)}</td>
                </tr>
              ))}</tbody>
            </table>
          ) : <p className="soft">Nothing has moved yet.</p>}
          <p className="soft row"><a href={`${atlantic.blockExplorers.default.url}/address/${s.address}`}>See the contract on Pharosscan</a></p>
        </section>
      </div>

      <div className="side">
        <section>
          <h2>{missing.length && canAct ? "Approve vaults" : "Next moves"}</h2>
          {missing.length > 0 && canAct ? (
            <>
              <ul className="moves">{missing.map((v) => <li key={v.address}><b>{v.name}</b><span>Up to {v.maxBps / 100}% of the treasury</span></li>)}</ul>
              <button className="btn go" disabled={off} onClick={() => run("Approving vaults", "Vaults approved.", missing.map((v) => ({ ...t, functionName: "setVault", args: [v.address, v.maxBps] })))}>Approve {missing.length} vaults</button>
            </>
          ) : p.total === 0n ? <p className="soft">Add some play money and a plan will show up here.</p> : (
            <>
              <ul className="moves">
                {p.actions.map((a) => <li key={a.kind + a.vault}><b>{a.kind === "deposit" ? "Put into" : "Pull from"} {a.name}</b><b>{usdc(a.amount)}</b><span>{a.reason}{a.steps.length ? ". Needs a forced exit" : ""}</span></li>)}
                {p.notes.map((n) => <li key={"n" + n.vault}><b>{n.name}</b><span>{n.text}</span></li>)}
              </ul>
              {p.actions.length && canAct
                ? <button className="btn go" disabled={off} onClick={() => run("Moving cash", "Done. The treasury matches the plan.", p.actions.map((a) => () => toCall(client, s.address, a)))}>Make {p.actions.length === 1 ? "this move" : `these ${p.actions.length} moves`}</button>
                : <p className="soft">{!p.actions.length ? "Nothing to move right now." : hasAgent ? "The agent makes these on its next check." : "The owner has to make these."}</p>}
              {p.actions.length > 0 && canAct && hasAgent && <p className="soft">Or leave it to the agent. It does this on its next check.</p>}
            </>
          )}
        </section>

        <section>
          <h2>Agent</h2>
          <p>{hasAgent
            ? `${s.agent.toLowerCase() === hosted?.toLowerCase() ? "The Ballast agent" : short(s.agent)} makes the moves above by itself. It cannot withdraw, and may lose at most ${usdc(s.costLeft)} more today to fees and rounding.`
            : "The agent is off. The owner makes each move."}</p>
          {canAct && <AgentForm hasAgent={hasAgent} off={off} set={(a) => run(a === zeroAddress ? "Switching the agent off" : "Switching the agent on", a === zeroAddress ? "The agent is off." : "The agent is on.", [{ ...t, functionName: "setAgent", args: [a] }])} />}
        </section>

        {canAct ? <OwnerForms s={s} d={d} client={client} off={off} run={run} /> : (
          <section>
            <h2>Limits</h2>
            <ul className="moves">
              <li><b>Cash reserve</b><b>{s.minCashBps / 100}%</b></li>
              <li><b>Loss limit</b><b>{s.maxLossBps / 100}%</b></li>
              <li><b>Agent&apos;s cost a day</b><b>{s.dailyCostBps / 100}%</b></li>
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}

function AgentForm({ hasAgent, off, set }: { hasAgent: boolean; off: boolean; set: (a: Address) => void }) {
  const [agent, setAgent] = useState("");
  if (hasAgent) return <div className="row"><button className="btn line" disabled={off} onClick={() => set(zeroAddress)}>Switch off</button></div>;
  const own = (
    <div className="row">
      <label className="field">Agent address<input placeholder="0x…" value={agent} onChange={(e) => setAgent(e.target.value.trim())} /></label>
      <button className="btn line" disabled={off || !isAddress(agent)} onClick={() => set(agent as Address)}>Use it</button>
    </div>
  );
  if (!hosted) return own;
  return (
    <>
      <div className="row"><button className="btn go" disabled={off} onClick={() => set(hosted)}>Switch on</button></div>
      <details><summary>Run your own agent instead</summary>{own}</details>
    </>
  );
}

function OwnerForms({ s, d, client, off, run }: { s: TreasuryState; d: Deployment; client: PublicClient; off: boolean; run: Run }) {
  const t = { address: s.address, abi: treasuryAbi } as const;
  const [out, setOut] = useState("");
  const [reserve, setReserve] = useState(String(s.minCashBps / 100));
  const [loss, setLoss] = useState(String(s.maxLossBps / 100));
  const [cost, setCost] = useState(String(s.dailyCostBps / 100));
  const [caps, setCaps] = useState<Record<string, string>>({});

  const amount = toUnits(out);
  const pulls = amount === null ? null : planWithdrawal(s, amount);
  const everything = s.cash + s.vaults.reduce((sum, v) => sum + (v.held < v.reach ? v.held : v.reach), 0n);
  const cashNow = () => client.readContract({ address: d.usdc, abi: usdcAbi, functionName: "balanceOf", args: [s.address] });

  const capOf = (v: { address: string; maxBps: number }) => caps[v.address] ?? String(v.maxBps / 100);
  const next = [toBps(reserve), toBps(loss), toBps(cost)] as const;
  const valid = next.every((x) => x !== null) && s.vaults.every((v) => toBps(capOf(v)) !== null);
  const steps: Step[] = [
    ...(next[0] !== s.minCashBps || next[1] !== s.maxLossBps || next[2] !== s.dailyCostBps
      ? [{ ...t, functionName: "setLimits", args: [{ minCashBps: next[0], maxLossBps: next[1], dailyCostBps: next[2] }] }] : []),
    ...s.vaults.filter((v) => toBps(capOf(v)) !== v.maxBps).map((v) => ({ ...t, functionName: "setVault", args: [v.address, toBps(capOf(v))] })),
  ];

  return (
    <>
      <section>
        <h2>Cash in and out</h2>
        <button className="btn line" disabled={off} onClick={() => run("Adding play money", "Added $10,000 of play money.", [{ address: d.usdc, abi: usdcAbi, functionName: "mint", args: [s.address, 10_000_000_000n] }])}>Add $10,000 play money</button>
        <div className="row">
          <label className="field">Amount to withdraw<input inputMode="decimal" placeholder="0.00" value={out} onChange={(e) => setOut(e.target.value)} /></label>
          <button className="btn" disabled={off || !pulls} onClick={() => {
            setOut("");
            run("Withdrawing", "Sent to your wallet.", [
              ...pulls!.map((a) => () => toCall(client, s.address, a)),
              { ...t, functionName: "withdraw", args: [d.usdc, s.owner, amount] },
            ]);
          }}>Withdraw</button>
        </div>
        {pulls && pulls.length > 0 && <p className="soft">First pulls {usdc(pulls.reduce((x, a) => x + a.amount, 0n))} back from {pulls.map((a) => shortName(a.name)).join(" and ")}.</p>}
        {amount !== null && !pulls && <p role="alert">Only {usdc(everything)} can come out right now.</p>}
        {everything > 0n && <p className="row"><button className="link" disabled={off} onClick={() => run("Taking everything out", "Everything that could leave is in your wallet.", [
          ...(planWithdrawal(s, everything) ?? []).map((a) => () => toCall(client, s.address, a)),
          async () => ({ ...t, functionName: "withdraw", args: [d.usdc, s.owner, await cashNow()] }),
        ])}>Take everything out, {usdc(everything)}</button></p>}
      </section>

      <section>
        <h2>Limits</h2>
        <div className="row">
          <label className="field">Cash reserve, %<input inputMode="decimal" value={reserve} onChange={(e) => setReserve(e.target.value)} /></label>
          <label className="field">Loss limit, %<input inputMode="decimal" value={loss} onChange={(e) => setLoss(e.target.value)} /></label>
          <label className="field">Daily cost, %<input inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} /></label>
          {s.vaults.map((v) => (
            <label key={v.address} className="field">{shortName(v.name)} cap<input inputMode="decimal" value={capOf(v)} onChange={(e) => setCaps({ ...caps, [v.address]: e.target.value })} /></label>
          ))}
        </div>
        <div className="row"><button className="btn line" disabled={off || !valid || !steps.length} onClick={() => run("Saving limits", "Limits saved.", steps)}>Save limits</button></div>
        {!valid && <p role="alert">Every limit must be between 0 and 100.</p>}
      </section>
    </>
  );
}
