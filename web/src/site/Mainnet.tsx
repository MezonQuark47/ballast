import { money, percent } from "@/lib/format";
import type { Watch } from "@/lib/watch";
import { Buoy } from "./Buoy";
import css from "./Mainnet.module.css";
import { Until } from "./Until";
import { Whale } from "./Whale";

const day = (time: number, clock = false) => new Date(time * 1000).toLocaleString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC", ...(clock ? { hour: "2-digit", minute: "2-digit" } : {}) });

/** The real vaults on Pharos, by how much could leave them now. */
export function Mainnet({ watch }: { watch: Watch | null }) {
  const most = Math.max(1, ...(watch?.vaults.map((v) => v.totalUsd) ?? []));
  const term = watch?.term, whale = watch?.vaults.find((v) => (v.bigHolder ?? 0) > 0.5);
  // Vaults that lend to the same market draw on the same cash, so their own numbers can add up to more than there is.
  const shared = watch !== null && watch.vaults.reduce((s, v) => s + v.reachUsd, 0) > watch.reachUsd * 1.02;
  return (
    <section id="mainnet" className={css.mainnet} data-dive="2.4 2.7" data-early="" suppressHydrationWarning>
      <Buoy className={css.title}>What could leave Pharos vaults today.</Buoy>
      {watch ? (
        <>
          {whale && <Whale share={percent(whale.bigHolder!)} vault={whale.name} />}
          <p className={css.intro}>A vault can only pay out the cash it has not lent. The agent reads that number before it goes in and again on every visit. These two hold {money(watch.totalUsd)} on mainnet, and {money(watch.reachUsd)} of it could leave now.{shared && " That is less than the two numbers below added up, because both lend to one market and would draw on the same cash."}</p>
          <ul className={css.vaults}>
            {watch.vaults.map((v) => (
              <li key={v.address} className="rise">
                <h3><a className="link" href={`https://www.pharosscan.xyz/address/${v.address}`}>{v.name}</a></h3>
                <div className={css.bar} role="img" aria-label={`Holds ${money(v.totalUsd)}, of which ${money(v.reachUsd)} can leave now.`}>
                  <i style={{ width: `${(v.totalUsd / most) * 100}%` }}><i style={{ width: `${Math.min(1, v.reachUsd / v.totalUsd) * 100}%` }} /></i>
                </div>
                <p className={css.figures}><b>{money(v.reachUsd)}</b> of {money(v.totalUsd)} can leave</p>
                <p className={css.facts}>
                  Lends against {v.collateral}{v.markets > 1 ? ` and ${v.markets - 1} others` : ""}.{" "}
                  {v.apy === null ? "Yield unknown." : `Paid ${percent(v.apy)} a year over the last week.`}{" "}
                  {v.bigHolder !== null && v.bigHolder > 0.2 && `One address holds ${percent(v.bigHolder)} of it.`}
                </p>
              </li>
            ))}
          </ul>
          {term && (
            <div className={css.term}>
              {term.askUntil !== null && term.askUntil > watch.time ? (
                <>
                  <h3>{term.name} pays once a quarter. The door closes in</h3>
                  <Until time={term.askUntil} from={watch.time} />
                  <p>Ask before {day(term.askUntil, true)} UTC to be paid{term.payday ? ` on ${day(term.payday)}` : ""}. {percent(term.leaving)} of its {money(term.totalUsd)} has already asked. The agent knows these dates and asks in time for your bills.</p>
                </>
              ) : (
                <><h3>{term.name} pays once a quarter.</h3><p>It takes no requests right now. {percent(term.leaving)} of its {money(term.totalUsd)} is waiting to leave.</p></>
              )}
            </div>
          )}
          <p className={css.source}>Read from Pharos mainnet at block {Number(watch.block).toLocaleString("en-US")}. Yields are after vault fees and will change. This is information, not advice.</p>
        </>
      ) : <p className={css.intro}>Pharos mainnet did not answer just now. The numbers come back with the next visit.</p>}
    </section>
  );
}
