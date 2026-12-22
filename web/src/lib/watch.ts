// Reads the live USDC vaults on Pharos mainnet. Read-only, no key needed.
import { createPublicClient, erc20Abi, http, parseAbi, type Address, type PublicClient } from "viem";
import { pharos } from "./chains.ts";
import { readFree } from "./free.ts";

const vaultAbi = parseAbi([
  "function totalAssets() view returns (uint256)",
  "function totalSupply() view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
]);

const USDC: Address = "0xC879C018dB60520F4355C26eD1a6D572cdAC1815";

const VAULTS: { address: Address; name: string; curator: string; knownHolder?: Address }[] = [
  {
    address: "0x1275671CcbFf43D9A0676F70c22d99A9328a5842",
    name: "RockawayX Reservoir Ecosystem",
    curator: "RockawayX",
    knownHolder: "0x289C204B35859bFb924B9C0759A4FE80f610671c",
  },
  { address: "0x047cD0a91E9B92ED979189a6C8A120bf280f02E5", name: "RockawayX USDC", curator: "RockawayX" },
];

export type WatchedVault = {
  address: Address;
  name: string;
  curator: string;
  collateral: string;
  totalUsd: number;
  freeUsd: number;
  /** Share of the vault held by one known large depositor, 0 to 1. */
  bigHolder: number | null;
};

export type Watch = { block: string; time: number; vaults: WatchedVault[] };

const usd = (v: bigint) => Number(v) / 1e6;

export async function readWatch(rpc?: string): Promise<Watch> {
  const client = createPublicClient({ chain: pharos, transport: http(rpc, { timeout: 12_000, retryCount: 1 }) }) as PublicClient;
  const block = await client.getBlock();
  const at = { blockNumber: block.number } as const;

  const vaults = await Promise.all(VAULTS.map(async (v) => {
    const c = { address: v.address, abi: vaultAbi } as const;
    const [total, supply, big, { free, collateral }] = await Promise.all([
      client.readContract({ ...c, functionName: "totalAssets", ...at }),
      client.readContract({ ...c, functionName: "totalSupply", ...at }),
      v.knownHolder ? client.readContract({ ...c, functionName: "balanceOf", args: [v.knownHolder], ...at }) : null,
      readFree(client, USDC, v.address, block.number),
    ]);
    const symbol = collateral
      ? await client.readContract({ address: collateral, abi: erc20Abi, functionName: "symbol", ...at })
      : "";
    return {
      address: v.address, name: v.name, curator: v.curator, collateral: symbol,
      totalUsd: usd(total),
      freeUsd: Math.min(usd(free), usd(total)),
      bigHolder: big === null || supply === 0n ? null : Number((big * 10_000n) / supply) / 10_000,
    };
  }));

  return { block: block.number.toString(), time: Number(block.timestamp), vaults };
}
