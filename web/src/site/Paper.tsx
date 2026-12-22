import css from "./Paper.module.css";

/** A sheet of a sea chart: depth lines, soundings, and the striped border that marks minutes of latitude. */
export function Paper({ id, children }: { id: string; children: React.ReactNode }) {
  return <section id={id} className={`sheet ${css.paper}`} data-cover="paper" suppressHydrationWarning><div className={css.frame}>{children}</div></section>;
}
