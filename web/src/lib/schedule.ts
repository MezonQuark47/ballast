// When a term vault pays, and until when it can be asked. There is no standard for this, so each kind is read its own way.
import { parseAbi, type Address, type PublicClient } from "viem";

const abi = parseAbi([
  "function nextPayout() view returns (uint256 noticeBy, uint256 payday)",
  "function epochManager() view returns (address)",
  "function currentEpoch() view returns (uint256)",
  "function getEpochInfo(uint256) view returns (uint256 depositFrom, uint256 depositTo, uint256 start, uint256 end, uint256 askFrom, uint256 askTo, uint256 price, uint256 settled, uint256 exists)",
  "function redeemRequests(uint256) view returns (uint256 epoch, address controller, address owner, uint256 shares)",
]);

export type Schedule = {
  /** For a request made now. Null while the vault takes no requests. */
  payout: { noticeBy: number; payday: number } | null;
  depositsUntil: number | null;
  /** The payday of one exit request. */
  paydayOf: (id: bigint) => Promise<number | null>;
};

const unknown: Schedule = { payout: null, depositsUntil: null, paydayOf: async () => null };

export async function readSchedule(client: PublicClient, vault: Address, now: number, blockNumber?: bigint): Promise<Schedule> {
  const v = { address: vault, abi } as const;
  const [demo, manager] = await client.multicall({
    blockNumber,
    contracts: [{ ...v, functionName: "nextPayout" }, { ...v, functionName: "epochManager" }],
  });
  if (demo.status === "success") {
    const [noticeBy, payday] = demo.result.map(Number);
    return { payout: { noticeBy, payday }, depositsUntil: null, paydayOf: async (id) => Number(id) };
  }
  if (manager.status === "failure") return unknown;

  // Axil Prime Credit runs in quarterly epochs, each with a deposit window and a deadline for exit requests.
  const m = { address: manager.result, abi } as const;
  const info = (epoch: bigint) => client.readContract({ ...m, functionName: "getEpochInfo", args: [epoch], blockNumber });
  try {
    const epoch = await client.readContract({ ...m, functionName: "currentEpoch", blockNumber });
    const [, depositTo, , end, askFrom, askTo] = (await info(epoch)).map(Number);
    return {
      payout: now >= askFrom && now <= askTo ? { noticeBy: askTo, payday: end } : null,
      depositsUntil: depositTo,
      paydayOf: async (id) => {
        const [asked] = await client.readContract({ ...v, functionName: "redeemRequests", args: [id], blockNumber });
        return asked === 0n ? null : Number((await info(asked))[3]);
      },
    };
  } catch {
    return unknown;
  }
}
