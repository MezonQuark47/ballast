// What happened, in the words the site uses.
import type { Facts, Limits } from "./facts.ts";
import { short, shortName, whole } from "./format.ts";
import type { Move } from "./treasury.ts";

/** The owner's five limits: field, name and how to write its value. */
export const LIMIT_WORDS: [keyof Limits, string, (v: number) => string][] = [
  ["minCashBps", "Reserve", (v) => `${v / 100}%`],
  ["billDays", "Bills covered in cash", (v) => `${v} days ahead`],
  ["maxLossBps", "Loss limit", (v) => `${v / 100}%`],
  ["maxTermBps", "Fixed-date vaults together", (v) => `${v / 100}%`],
  ["dailyCostBps", "Daily cost limit", (v) => `${v / 100}%`],
];

/** One line of the log. The order is that of MOVE_KINDS. */
export function moveText(m: Move, f: Pick<Facts, "vaults" | "bills">): string {
  const same = (a: string) => a.toLowerCase() === m.target.toLowerCase();
  const vault = f.vaults.find((v) => same(v.address)), bill = f.bills.find((b) => same(b.to));
  const name = vault ? shortName(vault.name) : bill?.label ?? short(m.target);
  const amount = whole(m.amount);
  return [
    `Put ${amount} into ${name}`, `Took ${amount} back from ${name}`, `Forced ${amount} out of ${name}`, `Sent ${amount} to the owner`,
    `Paid ${amount} to ${name}`, `Asked ${name} for ${amount}`, `Collected ${amount} from ${name}`, `Took back the request at ${name}`,
  ][m.kind] ?? amount;
}
