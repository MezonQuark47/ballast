// Reads the live USDC vaults on Pharos mainnet. Read-only, no key needed.
import { createPublicClient, erc20Abi, http, parseAbi, type Address, type PublicClient } from "viem";
import { pharos } from "./chains.ts";
import { readApy } from "./apy.ts";
import { jointReach, readExits, type Exits } from "./free.ts";
import { readSchedule } from "./schedule.ts";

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

/** Pays on fixed dates only. Shares waiting for the next payday sit in the vault itself. */
const TERM = { vault: "0xD0428799FbC35557834d33121BA4472692c8908a", share: "0xEC47E6f3EF1E7bc8e00F670aC3d5016798Fe44d0" } as const;

export type WatchedTerm = {
  address: Address;
  name: string;
  totalUsd: number;
  /** Share of the vault that has already asked to leave, 0 to 1. */
  leaving: number;
  /** Seconds. Null while the vault takes no requests. */
  askUntil: number | null;
  payday: number | null;
};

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

export type Watch = { block: string; time: number; totalUsd: number; reachUsd: number; vaults: WatchedVault[]; term: WatchedTerm | null };

const usd = (v: bigint) => Number(v) / 1e6;

async function readTerm(client: PublicClient, now: number, blockNumber: bigint): Promise<WatchedTerm> {
  const share = { address: TERM.share, abi: erc20Abi, blockNumber } as const;
  const [total, supply, waiting, { payout }] = await Promise.all([
    client.readContract({ address: TERM.vault, abi: vaultAbi, functionName: "totalAssets", blockNumber }),
    client.readContract({ ...share, functionName: "totalSupply" }),
    client.readContract({ ...share, functionName: "balanceOf", args: [TERM.vault] }),
    readSchedule(client, TERM.vault, now, blockNumber),
  ]);
  return {
    address: TERM.vault, name: "Axil Prime Credit", totalUsd: usd(total),
    leaving: supply === 0n ? 0 : Number((waiting * 10_000n) / supply) / 10_000,
    askUntil: payout?.noticeBy ?? null, payday: payout?.payday ?? null,
  };
}

export async function readWatch(rpc?: string): Promise<Watch> {
  // The public node allows few requests a second, so reads travel together and wait their turn.
  const client = createPublicClient({
    chain: pharos, batch: { multicall: { wait: 16 } }, transport: http(rpc, { timeout: 12_000, retryCount: 4, retryDelay: 400 }),
  }) as PublicClient;
  const block = await client.getBlock();
  const at = { blockNumber: block.number } as const;

  const term = readTerm(client, Number(block.timestamp), block.number).catch(() => null);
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
    term: await term,
  };
}
