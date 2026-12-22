import { cacheLife } from "next/cache";
import Image from "next/image";
import Link from "next/link";
import { createPublicClient, http, type PublicClient } from "viem";
import { Hero } from "@/components/Hero";
import { atlantic } from "@/lib/chains";
import saved from "@/lib/deployment.json";
import { ago, money, percent, usdc } from "@/lib/format";
import { MOVE_KINDS, nameOf, readMoves, type Deployment } from "@/lib/treasury";
import { readWatch } from "@/lib/watch";

const deployment = "factory" in saved ? (saved as unknown as Deployment) : null;

/** Refreshes about once a minute. A failed read is cached for the same short time. */
async function cachedWatch() {
  "use cache";
  cacheLife("minutes");
  return readWatch().catch(() => null);
}

async function cachedLog() {
  "use cache";
  cacheLife("minutes");
  if (!deployment?.demo) return [];
  const client = createPublicClient({ chain: atlantic, transport: http(undefined, { timeout: 12_000, retryCount: 1 }) }) as PublicClient;
  const now = Math.floor(Date.now() / 1000);
  const moves = await readMoves(client, deployment.demo, 5).catch(() => []);
  return moves.map((m) => ({ ...m, amount: usdc(m.amount), when: ago(now - m.time), name: nameOf(deployment, m.target) }));
}

const limits = [
  { still: "cash", n: "20%", what: "always stays in cash", why: "Ready to send, whatever the vaults are doing.", alt: "A steel piston in a glass cylinder, stopped above a layer of green liquid." },
  { still: "cap", n: "40%", what: "is the most one vault can hold", why: "A deposit that goes over the cap is refused.", alt: "Steel columns under a sheet of green glass. None of them passes it." },
  { still: "loss", n: "1%", what: "down, and deposits stop", why: "Counted from the vault's highest price. The agent then pulls you out.", alt: "A steel ball on a staircase, held on the first step by a green pin." },
  { still: "cost", n: "0.1%", what: "a day is all the agent can cost you", why: "One dollar in a thousand, even if its key is stolen.", alt: "A thousand small steel balls in rows. One is green." },
];

// Results of web/scripts/fork-scenario.ts.
const FULL = 2_881_819;
const drill = [
  { when: "Before", free: 2_881_819, ours: 199_960, text: "We hold $199,960. The vault can pay out $2.88M." },
  { when: "The largest depositor leaves", free: 288_182, ours: 199_960, text: "$2.59M goes in one withdrawal. $288,000 is left for everybody." },
  { when: "The agent's next check", free: 117_629, ours: 29_407, text: "It takes $170,553 back in one transaction. What stays is a quarter of what the vault can still pay." },
];

export default async function Home() {
  const [watch, log] = await Promise.all([cachedWatch(), cachedLog()]);

  return (
    <main>
      <Hero total={watch?.totalUsd ?? null} reach={watch?.reachUsd ?? 0} />

      <section id="limits" className="limits">
        <h2>Four limits. The contract enforces them, not a promise.</h2>
        <ul>{limits.map((l) => (
          <li key={l.still}>
            <Image src={`/orb/${l.still}.webp`} alt={l.alt} width={1400} height={1050} sizes="50vw" />
            <div><strong>{l.n}</strong><b>{l.what}</b><p>{l.why}</p></div>
          </li>
        ))}</ul>
        <p className="note">These are the defaults, and you can change each one. All you need is a wallet: one confirmation opens your treasury with the agent on. You never share a key, and you can switch the agent off at any time.</p>
      </section>

      <section id="drill" className="drill">
        <div className="intro">
          <h2>We let the biggest depositor walk out.</h2>
          <p>One address owns nearly all of the Reservoir vault. On a private copy of Pharos mainnet, we put $400,000 in a treasury, let the agent invest it, and had that address leave.</p>
        </div>
        <ol>{drill.map((s) => (
          <li key={s.when}>
            <h3>{s.when}</h3>
            <div className="bar" role="img" aria-label={`The vault can pay ${money(s.free)}. We hold ${money(s.ours)}.`}>
              <i style={{ width: `${(s.free / FULL) * 100}%` }}><i style={{ width: `${(s.ours / s.free) * 100}%` }} /></i>
            </div>
            <p>{s.text}</p>
          </li>
        ))}</ol>
        <p className="key"><i /> Cash the vault can pay out <i /> Our position. Bars are to scale. Run on 22 December 2026 with the script in the repository.</p>
      </section>

      {watch && (
        <section id="vaults" className="vaults">
          <h2>The vaults, live</h2>
          <table>
            <thead><tr><th>Vault</th><th>Can leave now</th><th>Holds</th><th>Yield, last week</th><th>Normal withdrawal</th><th>With a forced exit</th><th>Largest known holder</th></tr></thead>
            <tbody>{watch.vaults.map((v) => (
              <tr key={v.address}>
                <th scope="row"><a href={`https://www.pharosscan.xyz/address/${v.address}`}>{v.name}</a><small>Lends against {v.collateral}{v.markets > 1 ? ` and ${v.markets - 1} others` : ""}</small></th>
                <td className="part"><span className="mini"><i style={{ width: `${(v.reachUsd / v.totalUsd) * 100}%` }} /></span>{percent(v.reachUsd / v.totalUsd)}</td>
                <td>{money(v.totalUsd)}</td><td>{v.apy === null ? "Unknown" : percent(v.apy)}</td><td>{money(v.freeUsd)}</td><td>{money(v.reachUsd)}</td><td>{v.bigHolder === null ? "None known" : percent(v.bigHolder)}</td>
              </tr>
            ))}</tbody>
          </table>
          <p className="note">Pharos mainnet, block {Number(watch.block).toLocaleString("en-US")}. The two share one market, so together they can pay out {money(watch.reachUsd)}. Yield is after vault fees and will change.</p>
        </section>
      )}

      {log.length > 0 && (
        <section className="recent">
          <h2>What the agent did lately</h2>
          <ul>{log.map((m, i) => <li key={i}><span>{m.when}</span><b>{m.byAgent ? "Agent" : "Owner"}</b><span>{MOVE_KINDS[m.kind]}{m.kind === 3 ? "" : `, ${m.name}`}</span><strong>{m.amount}</strong></li>)}</ul>
        </section>
      )}

      <footer>
        <h2>See one running.</h2>
        <p className="buttons"><Link href="/treasury" className="btn light">Open the demo treasury</Link><a href="https://github.com/MezonQuark47/ballast" className="btn ghost">Read the source</a></p>
        <p>Ballast runs on the Pharos Atlantic testnet with play money. It has not been audited. Vault figures are information, not advice.</p>
      </footer>
    </main>
  );
}
