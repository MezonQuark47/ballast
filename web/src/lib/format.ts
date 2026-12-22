export const money = (n: number) =>
  n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `$${(n / 1e3).toFixed(0)}K` : `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
export const percent = (n: number) => n > 0.999 && n < 1 ? "over 99.9%" : `${(n * 100).toFixed(n < 0.1 || n > 0.99 ? 1 : 0)}%`;
export const usdc = (v: bigint) => `$${(Number(v) / 1e6).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** Whole dollars, for text. */
export const whole = (v: bigint): string => (v < 0n ? `-${whole(-v)}` : `$${(Number(v) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 0 })}`);
export const shortDay = (time: number) => new Date(time * 1000).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
export const longDay = (time: number) => new Date(time * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
export const shortName = (vault: string) => vault.replace(/^Demo /, "").replace(/ Vault$/, "");
export const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
export const ago = (seconds: number) => {
  const units: [number, string][] = [[86_400, "day"], [3_600, "hour"], [60, "minute"]];
  for (const [size, name] of units) {
    const n = Math.floor(seconds / size);
    if (n >= 1) return `${n} ${name}${n > 1 ? "s" : ""} ago`;
  }
  return "Just now";
};
/** How far away a date is. */
export const inWords = (seconds: number) => {
  const days = Math.round(seconds / 86_400);
  return seconds < 0 ? "overdue" : days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;
};
