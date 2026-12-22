// Why the chain said no, in words an owner understands.
import { BaseError, ContractFunctionRevertedError, UserRejectedRequestError } from "viem";

/** The contract's own error inside a failed call. A name is missing when a vault or token refused, not our contract. */
export function refusal(e: unknown): { name?: string; args: readonly unknown[] } | null {
  const inner = e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError) : null;
  return inner instanceof ContractFunctionRevertedError ? { name: inner.data?.errorName, args: inner.data?.args ?? [] } : null;
}

const WORDS: Record<string, string> = {
  OverCap: "It would go over one of the owner's caps.",
  CashTooLow: "It would leave too little cash for the reserve and coming bills.",
  LossLimitHit: "The vault's share price fell past the loss limit.",
  CostLimitHit: "The daily limit for the cost of moving money is used up.",
  Slippage: "The price moved in the meantime.",
  BadBlock: "Someone else has decided in the meantime.",
  BadBill: "One of the bills has no amount, no receiver or a date in the past.",
  TooMany: "A treasury can hold 16 bills and 12 vaults at most.",
  NotDue: "A bill is not due yet.",
  NothingToCollect: "There is nothing to collect yet.",
  NotOperator: "This address is neither the treasury's owner nor its agent.",
  NotOwner: "Only the treasury's owner can do that.",
};

/** Says in plain words why a transaction would fail. */
export function explain(e: unknown): string {
  const no = refusal(e);
  if (no) return no.name ? WORDS[no.name] ?? `The contract refused it (${no.name}).` : "A vault refused it.";
  if (e instanceof BaseError && e.walk((x) => x instanceof UserRejectedRequestError)) return "You said no in the wallet, so nothing was sent.";
  if (/insufficient funds|exceeds the balance/i.test(String(e))) return "This wallet has too little test PHRS for the network fee.";
  return `It could not be tried: ${e instanceof BaseError ? e.shortMessage : e instanceof Error ? e.message.split("\n")[0] : "unknown error"}`;
}
