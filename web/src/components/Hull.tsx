import type { CSSProperties } from "react";
import type { WatchedVault } from "@/lib/watch";
import { money, percent } from "@/lib/format";

/** A vault drawn as a hull. Width follows its size, the white line marks what can leave today. */
export function Hull({ v, largest }: { v: WatchedVault; largest: number }) {
  const free = v.totalUsd ? v.freeUsd / v.totalUsd : 0;
  const style = { "--free": `${(free * 100).toFixed(2)}%`, "--w": v.totalUsd / largest } as CSSProperties;
  return (
    <figure className="hull" style={style}>
      <div className="hull-body" role="img" aria-label={`${percent(free)} of ${v.name} can be withdrawn now`}>
        <div className="hull-dry" />
        <div className="hull-line"><span>{percent(free)} can leave</span></div>
        <ol className="draft" aria-hidden="true">{[20, 40, 60, 80].map((n) => <li key={n} style={{ top: `${n}%` }}>{n}</li>)}</ol>
        <div className="hull-text">
          <strong>{money(v.totalUsd - v.freeUsd)}</strong>
          <span>lent out against {v.collateral}</span>
        </div>
      </div>
      <figcaption>
        <h3>{v.name}</h3>
        <dl>
          <div><dt>In the vault</dt><dd>{money(v.totalUsd)}</dd></div>
          <div><dt>Free now</dt><dd>{money(v.freeUsd)}</dd></div>
          {v.bigHolder !== null && <div><dt>Largest known holder</dt><dd>{percent(v.bigHolder)}</dd></div>}
        </dl>
      </figcaption>
    </figure>
  );
}
