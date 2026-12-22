"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type CSSProperties } from "react";
import {
  BaseError, ContractFunctionRevertedError, isAddress, parseUnits, zeroAddress,
  type Abi, type Address, type PublicClient,
} from "viem";
import { useConnect, useConnection, useConnectors, useDisconnect, usePublicClient, useSwitchChain, useWalletClient } from "wagmi";
import { factoryAbi, treasuryAbi, usdcAbi } from "@/lib/abi";
import { atlantic } from "@/lib/chains";
import saved from "@/lib/deployment.json";
import { short, usdc } from "@/lib/format";
import { plan } from "@/lib/planner";
import { readTreasury, toCall, withBuffer, type Deployment, type TreasuryState } from "@/lib/treasury";

const deployment = "factory" in saved ? (saved as unknown as Deployment) : null;

const errors: Record<string, string> = {
  OverVaultCap: "That would put the vault over its cap.",
  CashTooLow: "That would leave less cash than your reserve.",
  LossLimitHit: "This vault is past your loss limit, so deposits are blocked.",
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

const METAMASK = "io.metamask";

const toBps = (s: string) => {
  const n = Number(s);
  return s.trim() !== "" && n >= 0 && n <= 100 ? Math.round(n * 100) : null;
};
const toUnits = (s: string) => (/^\d+(\.\d{1,6})?$/.test(s) && Number(s) > 0 ? parseUnits(s, 6) : null);

type Call = { address: Address; abi: Abi | readonly unknown[]; functionName: string; args: readonly unknown[] };
type Step = Call | (() => Promise<Call>);

export function Desk() {
  const account = useConnection();
  const connect = useConnect();
  const found = useConnectors();
  const wallets = [...found].sort((a, b) => Number(b.id === METAMASK) - Number(a.id === METAMASK));
  const disconnect = useDisconnect();
  const switchChain = useSwitchChain();
  const client = usePublicClient({ chainId: atlantic.id }) as PublicClient | undefined;
  const { data: wallet } = useWalletClient({ chainId: atlantic.id });
  const queries = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null);

  const treasury = useQuery({
    queryKey: ["treasury", account.address],
    enabled: Boolean(client && account.address && deployment),
    refetchInterval: 15_000,
    queryFn: async () => {
      const mine = await client!.readContract({
        address: deployment!.factory, abi: factoryAbi, functionName: "createdBy", args: [account.address!],
      });
      const last = mine.at(-1);
      return last ? readTreasury(client!, deployment!, last) : null;
    },
  });

  async function run(label: string, done: string, steps: Step[]) {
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
      await queries.invalidateQueries({ queryKey: ["treasury"] });
    }
  }

  if (!deployment) {
    return <Empty title="Not on testnet yet" text="The Ballast contracts are not deployed to Pharos Atlantic yet. The live vault figures on the front page already work." />;
  }
  if (!account.address) {
    return (
      <Empty title="Your treasury" text="Connect a wallet to open a treasury on the Pharos Atlantic testnet. It uses play money, so there is nothing to lose.">
        <div className="choices">
          {wallets.map((w, i) => (
            <button key={w.uid} className={i ? "btn line" : "btn"} disabled={connect.isPending} onClick={() => connect.mutate({ connector: w, chainId: atlantic.id })}>{w.name}</button>
          ))}
        </div>
        {!wallets.length && <p>No browser wallet found. Install MetaMask, then reload.</p>}
        {connect.error && <p role="alert">{explain(connect.error)}</p>}
      </Empty>
    );
  }
  if (account.chainId !== atlantic.id) {
    return (
      <Empty title="Wrong network" text={`${account.connector?.name ?? "Your wallet"} is on another network. Ballast runs on Pharos Atlantic.`}>
        <div className="choices">
          <button className="btn" onClick={() => switchChain.mutate({ chainId: atlantic.id })}>Switch network</button>
          <button className="btn line" onClick={() => disconnect.mutate({})}>Use another wallet</button>
        </div>
        {switchChain.error && <p role="alert">{explain(switchChain.error)}</p>}
      </Empty>
    );
  }
  if (treasury.isPending) return <Empty title="Your treasury" text="Reading the chain…" />;
  if (treasury.isError) {
    return (
      <Empty title="Could not read the chain" text="Pharos Atlantic did not answer.">
        <button className="btn" onClick={() => treasury.refetch()}>Try again</button>
      </Empty>
    );
  }

  const message = (busy || said) && <p className={`said${said?.bad && !busy ? " bad" : ""}`} role="status">{busy ? `${busy}…` : said!.text}</p>;
  if (!treasury.data) {
    return (
      <Empty title="Open a treasury" text="This deploys a contract that only you own. It starts with a 20% cash reserve and a 1% loss limit, and you can change both.">
        {message}
        <button className="btn" disabled={Boolean(busy) || !wallet} onClick={() => run("Opening your treasury", "Treasury open. Approve the vaults next.", [
          { address: deployment.factory, abi: factoryAbi, functionName: "create", args: [zeroAddress, 2_000, 100] },
        ])}>Open treasury</button>
      </Empty>
    );
  }

  return (
    <main className="desk">
      <div className="desk-top">
        <div>
          <h1>{usdc(plan(treasury.data).total)}</h1>
          <p className="who">Treasury {short(treasury.data.address)}, play money on testnet</p>
        </div>
        <button className="btn line small" onClick={() => disconnect.mutate({})}>Disconnect {short(account.address)}</button>
      </div>
      {message}
      <Board key={treasury.data.address} s={treasury.data} d={deployment} client={client!} busy={Boolean(busy) || !wallet} run={run} />
    </main>
  );
}

function Empty({ title, text, children }: { title: string; text: string; children?: React.ReactNode }) {
  return <main className="desk"><div className="empty"><h1>{title}</h1><p>{text}</p>{children}</div></main>;
}

function Board({ s, d, client, busy, run }: {
  s: TreasuryState; d: Deployment; client: PublicClient; busy: boolean;
  run: (label: string, done: string, steps: Step[]) => Promise<void>;
}) {
  const p = plan(s);
  const t = { address: s.address, abi: treasuryAbi } as const;
  const missing = d.vaults.filter((v) => !s.vaults.some((x) => x.address.toLowerCase() === v.address.toLowerCase()));
  const [reserve, setReserve] = useState(String(s.minCashBps / 100));
  const [loss, setLoss] = useState(String(s.maxLossBps / 100));
  const [caps, setCaps] = useState<Record<string, string>>({});
  const [agent, setAgent] = useState("");
  const [out, setOut] = useState("");

  const capOf = (v: { address: string; maxBps: number }) => caps[v.address] ?? String(v.maxBps / 100);
  const limits = [toBps(reserve), toBps(loss)] as const;
  const changedCaps = s.vaults.filter((v) => toBps(capOf(v)) !== v.maxBps);
  const limitsChanged = limits[0] !== s.minCashBps || limits[1] !== s.maxLossBps;
  const valid = limits.every((x) => x !== null) && s.vaults.every((v) => toBps(capOf(v)) !== null);
  const amount = toUnits(out);
  const hasAgent = s.agent !== zeroAddress;

  const saveRules: Step[] = [
    ...(limitsChanged ? [{ ...t, functionName: "setLimits", args: limits }] : []),
    ...changedCaps.map((v) => ({ ...t, functionName: "setVault", args: [v.address, toBps(capOf(v))] })),
  ];

  return (
    <div className="cols">
      <div className="stack">
        <div className="slab cash" style={{ "--size": Number(s.cash) + 1 } as CSSProperties}>
          <div><b>Cash</b><small>Ready to send. Reserve {s.minCashBps / 100}%</small></div>
          <span className="figure">{usdc(s.cash)}</span>
        </div>
        {s.vaults.map((v) => (
          <div key={v.address} className="slab" style={{ "--size": Number(v.held) + 1 } as CSSProperties}>
            <div><b>{v.name}</b><small>Cap {v.maxBps / 100}%. Vault can pay out {usdc(v.free)} now</small></div>
            <span className="figure">{usdc(v.held)}</span>
          </div>
        ))}
      </div>

      <div>
        <section className="panel">
          <h2>{missing.length ? "Approve vaults" : p.total === 0n ? "Add cash" : "Next moves"}</h2>
          {missing.length > 0 ? (
            <>
              <ul className="moves">{missing.map((v) => <li key={v.address}><b>{v.name}</b><span>Up to {v.maxBps / 100}% of the treasury</span></li>)}</ul>
              <button className="btn go" disabled={busy} onClick={() => run("Approving vaults", "Vaults approved.", missing.map((v) => ({ ...t, functionName: "setVault", args: [v.address, v.maxBps] })))}>Approve {missing.length} vaults</button>
            </>
          ) : p.total === 0n ? (
            <p>Add some play money below and a plan will show up here.</p>
          ) : (
            <>
              <ul className="moves">
                {p.actions.map((a) => (
                  <li key={a.kind + a.vault}><b>{a.kind === "deposit" ? "Put into" : "Pull from"} {a.name}</b><span className="num" style={{ gridColumn: "auto" }}>{usdc(a.amount)}</span><span>{a.reason}</span></li>
                ))}
                {p.notes.map((n) => <li key={"n" + n.vault} className="note"><b>{n.name}</b><span>{n.text}</span></li>)}
              </ul>
              {p.actions.length ? (
                <button className="btn go" disabled={busy} onClick={() => run("Moving cash", "Done. The treasury matches the plan.", p.actions.map((a) => () => toCall(client, s.address, a)))}>Make {p.actions.length === 1 ? "this move" : `these ${p.actions.length} moves`}</button>
              ) : <p>{p.notes.length ? "No moves to make right now." : "Nothing to move. The treasury is inside every limit."}</p>}
            </>
          )}
        </section>

        <section className="panel">
          <h2>Cash in and out</h2>
          <div className="row">
            <label className="field">Amount to withdraw<input inputMode="decimal" placeholder="0.00" value={out} onChange={(e) => setOut(e.target.value)} /></label>
            <button className="btn line" disabled={busy || amount === null || amount > s.cash} onClick={() => {
              setOut("");
              run("Withdrawing", "Sent to your wallet.", [{ ...t, functionName: "withdraw", args: [d.usdc, s.owner, amount] }]);
            }}>Withdraw</button>
            <button className="btn" disabled={busy} onClick={() => run("Adding play money", "Added $10,000 of play money.", [{ address: d.usdc, abi: usdcAbi, functionName: "mint", args: [s.address, 10_000_000_000n] }])}>Add $10,000 play money</button>
          </div>
          {amount !== null && amount > s.cash && <p role="alert">Only {usdc(s.cash)} is in cash. Raise the cash reserve to have more pulled back.</p>}
        </section>

        <section className="panel">
          <h2>Your limits</h2>
          <div className="row">
            <label className="field">Cash reserve, %<input inputMode="decimal" value={reserve} onChange={(e) => setReserve(e.target.value)} /></label>
            <label className="field">Loss limit, %<input inputMode="decimal" value={loss} onChange={(e) => setLoss(e.target.value)} /></label>
          </div>
          {s.vaults.length > 0 && <div className="row">{s.vaults.map((v) => (
            <label key={v.address} className="field">{v.name.replace(/^Demo | Vault$/g, "")} cap, %<input inputMode="decimal" value={capOf(v)} onChange={(e) => setCaps({ ...caps, [v.address]: e.target.value })} /></label>
          ))}</div>}
          <div className="row"><button className="btn line" disabled={busy || !valid || !saveRules.length} onClick={() => run("Saving limits", "Limits saved.", saveRules)}>Save limits</button></div>
          {!valid && <p role="alert">Every limit must be between 0 and 100.</p>}
        </section>

        <section className="panel">
          <h2>Agent</h2>
          {hasAgent ? (
            <>
              <p>{short(s.agent)} can make the moves above for you, inside your limits. It cannot withdraw.</p>
              <div className="row"><button className="btn line" disabled={busy} onClick={() => run("Switching the agent off", "The agent is off.", [{ ...t, functionName: "setAgent", args: [zeroAddress] }])}>Switch off</button></div>
            </>
          ) : (
            <>
              <p>No agent. You make each move yourself. Add an agent&apos;s address to have it done for you.</p>
              <div className="row">
                <label className="field">Agent address<input placeholder="0x…" value={agent} onChange={(e) => setAgent(e.target.value.trim())} /></label>
                <button className="btn line" disabled={busy || !isAddress(agent)} onClick={() => run("Setting the agent", "The agent is on.", [{ ...t, functionName: "setAgent", args: [agent] }])}>Switch on</button>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
