import { cacheLife } from "next/cache";
import Link from "next/link";
import { Hull } from "@/components/Hull";
import { money } from "@/lib/format";
import { readWatch } from "@/lib/watch";

/** Refreshes about once a minute. A failed read is cached for the same short time. */
async function cachedWatch() {
  "use cache";
  cacheLife("minutes");
  return readWatch().catch(() => null);
}

const rules = [
  ["Cap per vault", "Say how much of your cash one vault may hold. The contract refuses a deposit that goes over."],
  ["Cash reserve", "A slice stays as plain USDC in your treasury, ready to send."],
  ["Loss limit", "If a vault's share price falls past your limit, it takes no more deposits and the agent pulls out."],
  ["Exit check", "The agent keeps your position under a quarter of what the vault can pay out right now."],
];

export default async function Home() {
  const watch = await cachedWatch();
  const total = watch?.vaults.reduce((s, v) => s + v.totalUsd, 0) ?? 0;
  const free = watch?.vaults.reduce((s, v) => s + v.freeUsd, 0) ?? 0;
  const largest = Math.max(1, ...(watch?.vaults.map((v) => v.totalUsd) ?? []));

  return (
    <main>
      <section className="hero">
        <h1>{watch ? <>{money(total)} is in.<br />{money(free)} can come out now.</> : <>Know what can come out before you put money in.</>}</h1>
        <div className="hero-side">
          <p>Ballast puts idle USDC into yield vaults on Pharos and watches the exits. You set the limits. A contract you own enforces them.</p>
          <Link href="/treasury" className="btn">Open a testnet treasury</Link>
        </div>
      </section>

      <section id="vaults" className="dock">
        {watch ? (
          <>
            <div className="hulls">{watch.vaults.map((v) => <Hull key={v.address} v={v} largest={largest} />)}</div>
            <p className="source">
              Two USDC vaults on Pharos mainnet, read from the chain at block {Number(watch.block).toLocaleString("en-US")}.
              Width shows vault size. Free cash changes as borrowers repay or borrow more.
            </p>
          </>
        ) : <p className="source">Pharos did not answer just now. Reload in a minute for live vault figures.</p>}
      </section>

      <section id="rules" className="rules">
        <div className="rules-top"><h2>The agent moves money. It cannot take it.</h2>
        <p className="lead">Your treasury is its own contract. The agent&apos;s key can shift USDC between that contract and vaults you approved, and nowhere else. You can switch it off, or take out your cash and vault shares, at any time.</p></div>
        <dl>{rules.map(([t, d]) => <div key={t}><dt>{t}</dt><dd>{d}</dd></div>)}</dl>
        <p className="fine">The first three limits are checked by the contract, on every deposit. Pulling out after a loss and the exit check are done by the agent.</p>
      </section>

      <footer>
        <p>Testnet software, not audited. Vault figures are information, not advice.</p>
      </footer>
    </main>
  );
}
