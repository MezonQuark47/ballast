// The demo treasury: a made-up import company with its bills, wishes and vaults. Testnet play money only.
import { keccak256, toHex, type Address } from "viem";
import { DAY } from "./facts.ts";
import type { NewBill, Terms } from "./treasury.ts";

const usd = (n: number) => BigInt(n) * 1_000_000n;
/** Nobody has the key to these. Play money that arrives there is gone. */
const payee = (name: string) => `0x${keccak256(toHex(`ballast demo ${name}`)).slice(26)}` as Address;

export const GROUPS = [{ name: "Business loans", maxBps: 4_000 }];

/** Size, rate and lent share differ on purpose, so no two vaults ask for the same decision. */
export const VAULTS = [
  { name: "Demo T-Bill Vault", symbol: "dTBILL", size: usd(240_000), lentPercent: 60n, rate: 700n, maxBps: 4_000, group: 0, term: false },
  { name: "Demo Trade Credit Vault", symbol: "dTRADE", size: usd(240_000), lentPercent: 70n, rate: 950n, maxBps: 3_000, group: 1, term: false },
  { name: "Demo Consumer Credit Vault", symbol: "dCONS", size: usd(60_000), lentPercent: 97n, rate: 1_400n, maxBps: 2_000, group: 0, term: false },
  { name: "Demo Private Credit Vault", symbol: "dPRIV", size: usd(200_000), lentPercent: 95n, rate: 1_250n, maxBps: 2_500, group: 1, term: true },
];

export const CASH = usd(60_000);

export const MANDATE =
  "This money runs a small import company. Payroll and rent come first and must never wait for a vault to pay out. "
  + "Keep most of our savings where we can reach them any day. Up to a fifth may go into private credit for the better yield, "
  + "as long as it is back before we need it. No consumer loans, please.";

/** The next time of day on a weekday (0 is Sunday) or on a day of the month, in UTC. */
export const nextWeekday = (now: number, weekday: number, hour: number) => {
  const d = new Date(now * 1000);
  const at = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + ((weekday - d.getUTCDay() + 7) % 7), hour) / 1000;
  return at > now ? at : at + 7 * DAY;
};
export const nextMonthday = (now: number, day: number, hour: number) => {
  const d = new Date(now * 1000);
  const at = (month: number) => Date.UTC(d.getUTCFullYear(), month, day, hour) / 1000;
  return at(d.getUTCMonth()) > now ? at(d.getUTCMonth()) : at(d.getUTCMonth() + 1);
};

export const bills = (now: number): NewBill[] => [
  { to: payee("payroll"), label: "Payroll", amount: usd(4_200), due: nextMonthday(now, 1, 9), repeat: 2 },
  { to: payee("rent"), label: "Office rent", amount: usd(1_100), due: nextMonthday(now, 5, 9), repeat: 2 },
  { to: payee("suppliers"), label: "Freight forwarder", amount: usd(350), due: nextWeekday(now, 3, 15), repeat: 1 },
];

export const terms = (now: number, caps: Terms["caps"]): Terms => ({
  limits: { minCashBps: 1_000, maxLossBps: 100, dailyCostBps: 10, maxTermBps: 2_500, billDays: 14 },
  caps, groupCaps: GROUPS.map((g) => g.maxBps), bills: bills(now), mandate: MANDATE,
});
