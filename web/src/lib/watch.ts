// Reads the live USDC vaults on Pharos mainnet. Read-only, no key needed.
import {
  createPublicClient, decodeAbiParameters, erc20Abi, http, keccak256, parseAbi, type Address,
} from "viem";
import { pharos } from "./chains.ts";

const vaultAbi = parseAbi([
  "function totalAssets() view returns (uint256)",
  "function totalSupply() view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
  "function convertToAssets(uint256) view returns (uint256)",
  "function liquidityData() view returns (bytes)",
  "function liquidityAdapter() view returns (address)",
  "function morpho() view returns (address)",
  "function market(bytes32) view returns (uint128 supply, uint128 supplyShares, uint128 borrow, uint128 borrowShares, uint128 lastUpdate, uint128 fee)",
]);

const marketParams = [{
  type: "tuple",
  components: [
    { name: "loanToken", type: "address" },
    { name: "collateralToken", type: "address" },
    { name: "oracle", type: "address" },
    { name: "irm", type: "address" },
    { name: "lltv", type: "uint256" },
  ],
}] as const;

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
  const client = createPublicClient({ chain: pharos, transport: http(rpc, { timeout: 12_000, retryCount: 1 }) });
  const block = await client.getBlock();
  const at = { blockNumber: block.number } as const;

  const vaults = await Promise.all(VAULTS.map(async (v) => {
    const c = { address: v.address, abi: vaultAbi } as const;
    const [total, supply, data, adapter, idle, big] = await Promise.all([
      client.readContract({ ...c, functionName: "totalAssets", ...at }),
      client.readContract({ ...c, functionName: "totalSupply", ...at }),
      client.readContract({ ...c, functionName: "liquidityData", ...at }),
      client.readContract({ ...c, functionName: "liquidityAdapter", ...at }),
      client.readContract({ address: USDC, abi: erc20Abi, functionName: "balanceOf", args: [v.address], ...at }),
      v.knownHolder ? client.readContract({ ...c, functionName: "balanceOf", args: [v.knownHolder], ...at }) : null,
    ]);
    const [market] = decodeAbiParameters(marketParams, data);
    const morpho = await client.readContract({ address: adapter, abi: vaultAbi, functionName: "morpho", ...at });
    const [[supplied, , borrowed], collateral] = await Promise.all([
      client.readContract({ address: morpho, abi: vaultAbi, functionName: "market", args: [keccak256(data)], ...at }),
      client.readContract({ address: market.collateralToken, abi: erc20Abi, functionName: "symbol", ...at }),
    ]);
    // Withdrawals use idle cash, then this one market's unborrowed cash.
    const free = idle + supplied - borrowed;
    return {
      address: v.address, name: v.name, curator: v.curator, collateral,
      totalUsd: usd(total),
      freeUsd: Math.min(usd(free), usd(total)),
      bigHolder: big === null || supply === 0n ? null : Number((big * 10_000n) / supply) / 10_000,
    };
  }));

  return { block: block.number.toString(), time: Number(block.timestamp), vaults };
}
