"use client";
import { useBalance, useConnect, useConnection, useConnectors, useDisconnect, useSwitchChain } from "wagmi";
import { atlantic } from "@/lib/chains";
import { short } from "@/lib/format";
import { explain } from "@/lib/refusal";
import css from "./Wallet.module.css";

const METAMASK = "io.metamask";
const FAUCET = "https://port.pharos.xyz/faucet";
/** Opening a treasury and a few changes fit in this much. */
const ENOUGH = 3_000_000_000_000_000n;

/** Who is looking, on which network, and whether they can pay the network fee. */
export function Wallet({ plain = false }: { plain?: boolean }) {
  const account = useConnection();
  const connect = useConnect(), disconnect = useDisconnect(), change = useSwitchChain();
  const wallets = [...useConnectors()].sort((a, b) => Number(b.id === METAMASK) - Number(a.id === METAMASK));
  const { data: balance } = useBalance({ address: account.address, chainId: atlantic.id, query: { enabled: Boolean(account.address) } });
  const error = connect.error ?? change.error;

  return (
    <div className={css.wallet} data-plain={plain || undefined}>
      {account.address ? (
        <>
          {account.chainId !== atlantic.id
            ? <button className="btn small" disabled={change.isPending} onClick={() => change.mutate({ chainId: atlantic.id })}>Switch to Pharos Atlantic</button>
            : balance && balance.value < ENOUGH && <span>You need a little test PHRS for fees. <a className="link" href={FAUCET} target="_blank" rel="noreferrer">Get some</a></span>}
          {!plain && <button className="link" onClick={() => disconnect.mutate({})}>Disconnect {short(account.address)}</button>}
        </>
      ) : wallets.length > 0 ? (
        <>
          {wallets.slice(1, 4).map((w) => <button key={w.uid} className="link" disabled={connect.isPending} onClick={() => connect.mutate({ connector: w, chainId: atlantic.id })}>{w.name}</button>)}
          <button className="btn small" disabled={connect.isPending} onClick={() => connect.mutate({ connector: wallets[0], chainId: atlantic.id })}>Connect {wallets[0].name}</button>
        </>
      ) : <span>To open your own treasury you need a browser wallet, such as <a className="link" href="https://metamask.io/download" target="_blank" rel="noreferrer">MetaMask</a>.</span>}
      {error && <span role="alert">{explain(error)}</span>}
    </div>
  );
}
