"use client";
import { useCallback, useState } from "react";
import { encodeFunctionData, zeroHash, type Abi, type Address, type Hex, type PublicClient, type TransactionReceipt } from "viem";
import { usePublicClient, useWalletClient } from "wagmi";
import { treasuryAbi, usdcAbi, vaultAbi } from "@/lib/abi";
import { atlantic } from "@/lib/chains";
import { deployment } from "@/lib/deployment";
import type { Facts } from "@/lib/facts";
import type { Step } from "@/lib/planner";
import { explain } from "@/lib/refusal";
import { actCall, toCalls, withBuffer } from "@/lib/treasury";

type Call = { address: Address; abi: Abi | readonly unknown[]; functionName: string; args: readonly unknown[] };
export type Said = { text: string; tone: "wait" | "good" | "bad"; hash?: Hex };
/** Tries a call, has the wallet sign it and waits for it to land. Gives the receipt, or null when nothing happened. */
export type Sign = (done: string, make: () => Call | Promise<Call>) => Promise<TransactionReceipt | null>;

export function useSign(settled: () => Promise<unknown>) {
  const client = usePublicClient({ chainId: atlantic.id }) as PublicClient | undefined;
  const { data: wallet } = useWalletClient({ chainId: atlantic.id });
  const [said, setSaid] = useState<Said | null>(null);

  const sign: Sign = useCallback(async (done, make) => {
    if (!wallet || !client) return null;
    setSaid({ text: "Trying it on the contract first", tone: "wait" });
    try {
      const call = { ...await make(), account: wallet.account } as Parameters<typeof wallet.writeContract>[0];
      const gas = withBuffer(await client.estimateContractGas(call as Parameters<typeof client.estimateContractGas>[0]));
      setSaid({ text: "Confirm it in your wallet", tone: "wait" });
      const hash = await wallet.writeContract({ ...call, gas } as typeof call);
      setSaid({ text: "On its way", tone: "wait", hash });
      const receipt = await client.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error("The transaction failed on chain, so nothing changed.");
      await settled();
      setSaid({ text: done, tone: "good", hash });
      return receipt;
    } catch (e) {
      setSaid({ text: explain(e), tone: "bad" });
      return null;
    }
  }, [wallet, client, settled]);

  return { sign, said, busy: said?.tone === "wait", ready: Boolean(wallet && client), client, clear: () => setSaid(null) };
}

/** Everything an owner does goes out as one decision with a reason, the same way the agent does it. */
export const ownerCall = (f: Facts, reason: string, calls: Hex[]) => actCall(f, zeroHash, reason, calls);

/** Brings back what is missing and sends the cash to the owner, in one transaction. */
export async function withdrawCall(client: PublicClient, f: Facts, amount: bigint, pulls: Step[]) {
  const send = encodeFunctionData({ abi: treasuryAbi, functionName: "withdraw", args: [deployment.usdc, f.owner, amount] });
  return ownerCall(f, "The owner takes money out.", [...await toCalls(client, f, pulls), send]);
}

/** Vault shares instead of cash, for a vault that cannot pay. */
export async function sharesCall(client: PublicClient, f: Facts, vault: Address) {
  const [, , , , , share] = await client.readContract({ address: f.address, abi: treasuryAbi, functionName: "rules", args: [vault] });
  const amount = await client.readContract({ address: share, abi: vaultAbi, functionName: "balanceOf", args: [f.address] });
  return { address: f.address, abi: treasuryAbi, functionName: "withdraw", args: [share, f.owner, amount] } as const;
}

export const mintCall = (to: Address, amount: bigint) => ({ address: deployment.usdc, abi: usdcAbi, functionName: "mint", args: [to, amount] }) as const;
