// Reads the live USDC vaults on Pharos mainnet. Read-only, no key needed.
import { createPublicClient, erc20Abi, http, parseAbi, type Address, type PublicClient } from "viem";
import { pharos } from "./chains.ts";
import { readApy } from "./apy.ts";
import { jointReach, readExits, type Exits } from "./free.ts";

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
  /** What the vault's largest market lends against. */
  collateral: string;
  markets: number;
  apy: number | null;
  totalUsd: number;
  /** What a normal withdrawal can take now. */
  freeUsd: number;
  /** The same with a forced exit on top. */
  reachUsd: number;
  /** Share of the vault held by one known large depositor, 0 to 1. */
  bigHolder: number | null;
};

export type Watch = { block: string; time: number; totalUsd: number; reachUsd: number; vaults: WatchedVault[] };

const usd = (v: bigint) => Number(v) / 1e6;

export async function readWatch(rpc?: string): Promise<Watch> {
  const client = createPublicClient({ chain: pharos, transport: http(rpc, { timeout: 12_000, retryCount: 1 }) }) as PublicClient;
  const block = await client.getBlock();
  const at = { blockNumber: block.number } as const;

  const read = await Promise.all(VAULTS.map(async (v) => {
    const c = { address: v.address, abi: vaultAbi } as const;
    const [total, supply, big, exits, apy] = await Promise.all([
      client.readContract({ ...c, functionName: "totalAssets", ...at }),
      client.readContract({ ...c, functionName: "totalSupply", ...at }),
      v.knownHolder ? client.readContract({ ...c, functionName: "balanceOf", args: [v.knownHolder], ...at }) : null,
      readExits(client, USDC, v.address, block.number),
      readApy(client, v.address),
    ]);
    const main = [...exits.markets].sort((a, b) => (a.position < b.position ? 1 : -1))[0];
    const symbol = main
      ? await client.readContract({ address: main.collateral, abi: erc20Abi, functionName: "symbol", ...at })
      : "";
    const watched: WatchedVault = {
      address: v.address, name: v.name, curator: v.curator, collateral: symbol, markets: exits.markets.filter((m) => m.position > 0n).length, apy,
      totalUsd: usd(total),
      freeUsd: Math.min(usd(exits.free), usd(total)),
      reachUsd: Math.min(usd(exits.reach), usd(total)),
      bigHolder: big === null || supply === 0n ? null : Number((big * 10_000n) / supply) / 10_000,
    };
    return { watched, exits, total };
  }));

  return {
    block: block.number.toString(), time: Number(block.timestamp),
    totalUsd: usd(read.reduce((s, r) => s + r.total, 0n)),
    reachUsd: usd(jointReach(read.map((r): Exits => r.exits))),
    vaults: read.map((r) => r.watched),
  };
}
