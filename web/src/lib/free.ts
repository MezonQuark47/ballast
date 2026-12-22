// How much cash can leave a vault right now, and by which door. Vaults do not agree on how to report this.
import { encodeAbiParameters, erc20Abi, keccak256, parseAbi, zeroAddress, type Address, type Hex, type PublicClient } from "viem";

const abi = parseAbi([
  "function freeLiquidity() view returns (uint256)",
  "function liquidityData() view returns (bytes)",
  "function liquidityAdapter() view returns (address)",
  "function adaptersLength() view returns (uint256)",
  "function adapters(uint256) view returns (address)",
  "function forceDeallocatePenalty(address) view returns (uint256)",
  "function morpho() view returns (address)",
  "function marketIdsLength() view returns (uint256)",
  "function marketIds(uint256) view returns (bytes32)",
  "function idToMarketParams(bytes32) view returns (address loanToken, address collateralToken, address oracle, address irm, uint256 lltv)",
  "function market(bytes32) view returns (uint128 supply, uint128 supplyShares, uint128 borrow, uint128 borrowShares, uint128 lastUpdate, uint128 fee)",
  "function position(bytes32, address) view returns (uint256 supplyShares, uint128 borrowShares, uint128 collateral)",
]);

const marketParams = [
  { name: "loanToken", type: "address" },
  { name: "collateralToken", type: "address" },
  { name: "oracle", type: "address" },
  { name: "irm", type: "address" },
  { name: "lltv", type: "uint256" },
] as const;

export type ForceStep = { adapter: Address; data: Hex; assets: bigint };
export type Market = {
  id: Hex;
  collateral: Address;
  /** Cash in the market nobody has borrowed. Other vaults may be counting on the same cash. */
  unborrowed: bigint;
  /** What this vault has lent there. */
  position: bigint;
  /** True for the one market a normal withdrawal may use. */
  normal: boolean;
  penalty: bigint;
};
export type Exits = {
  idle: bigint;
  /** A normal withdrawal can pay this much. */
  free: bigint;
  /** With a forced exit on top, where the vault charges no penalty for it. */
  reach: bigint;
  steps: ForceStep[];
  markets: Market[];
};

const min = (a: bigint, b: bigint) => (a < b ? a : b);

/**
 * Demo vaults answer freeLiquidity(). A Morpho Vault V2 pays a normal withdrawal from idle cash, then
 * from the one market named in liquidityData. Anyone may also call forceDeallocate to free cash from its
 * other markets. For any other vault only idle cash counts, which errs on the low side.
 */
export async function readExits(client: PublicClient, asset: Address, vault: Address, blockNumber?: bigint): Promise<Exits> {
  const v = { address: vault, abi } as const;
  const [idleRead, own, main, data, count] = await client.multicall({
    blockNumber,
    contracts: [
      { address: asset, abi: erc20Abi, functionName: "balanceOf", args: [vault] },
      { ...v, functionName: "freeLiquidity" },
      { ...v, functionName: "liquidityAdapter" },
      { ...v, functionName: "liquidityData" },
      { ...v, functionName: "adaptersLength" },
    ],
  });
  // The token always answers, so a failure here is the network's and must not read as "no cash".
  if (idleRead.status === "failure") throw idleRead.error;
  const idle = idleRead.result;
  if (own.status === "success") return { idle, free: own.result, reach: own.result, steps: [], markets: [] };
  if (main.status === "failure" || data.status === "failure" || count.status === "failure") {
    return { idle, free: idle, reach: idle, steps: [], markets: [] };
  }

  const normalId = main.result === zeroAddress ? null : keccak256(data.result);
  const adapters = await client.multicall({
    blockNumber, allowFailure: false,
    contracts: Array.from({ length: Number(count.result) }, (_, i) => ({ ...v, functionName: "adapters" as const, args: [BigInt(i)] as const })),
  });
  const found = (await Promise.all(adapters.map((a) => readAdapter(client, vault, a, normalId, blockNumber)))).flat();

  let free = idle;
  let reach = idle;
  const steps: ForceStep[] = [];
  for (const { market: m, adapter, data: params } of found) {
    const cash = min(m.unborrowed, m.position);
    if (m.normal) {
      free += cash;
      reach += cash;
    } else if (m.penalty === 0n) {
      // A little under the full amount, because someone may borrow a bit before the call lands.
      const assets = (cash * 999n) / 1000n;
      if (assets > 0n) steps.push({ adapter, data: params, assets });
      reach += assets;
    }
  }
  steps.sort((a, b) => (a.assets < b.assets ? 1 : -1));
  return { idle, free, reach, steps, markets: found.map((f) => f.market) };
}

async function readAdapter(client: PublicClient, vault: Address, adapter: Address, normalId: Hex | null, blockNumber?: bigint) {
  const a = { address: adapter, abi } as const;
  const [penalty, morphoRead, length] = await client.multicall({
    blockNumber,
    contracts: [
      { address: vault, abi, functionName: "forceDeallocatePenalty", args: [adapter] },
      { ...a, functionName: "morpho" },
      { ...a, functionName: "marketIdsLength" },
    ],
  });
  // Another kind of adapter. Its cash is not counted.
  if (penalty.status === "failure" || morphoRead.status === "failure" || length.status === "failure") return [];
  const morpho = { address: morphoRead.result, abi } as const;
  const ids = await client.multicall({
    blockNumber, allowFailure: false,
    contracts: Array.from({ length: Number(length.result) }, (_, i) => ({ ...a, functionName: "marketIds" as const, args: [BigInt(i)] as const })),
  });
  return Promise.all(ids.map(async (id) => {
    const [params, [supply, supplyShares, borrow], [shares]] = await client.multicall({
      blockNumber, allowFailure: false,
      contracts: [
        { ...morpho, functionName: "idToMarketParams", args: [id] },
        { ...morpho, functionName: "market", args: [id] },
        { ...morpho, functionName: "position", args: [id, adapter] },
      ],
    });
    const market: Market = {
      id, collateral: params[1], unborrowed: supply - borrow,
      position: supplyShares === 0n ? 0n : (shares * supply) / supplyShares,
      normal: id === normalId, penalty: penalty.result,
    };
    return { market, adapter, data: encodeAbiParameters(marketParams, params) };
  }));
}

/** Forced steps that cover what a normal withdrawal cannot, largest market first. */
export function stepsFor(exits: Pick<Exits, "free" | "steps">, amount: bigint): ForceStep[] {
  let short = amount - exits.free;
  const used: ForceStep[] = [];
  for (const s of exits.steps) {
    if (short <= 0n) break;
    const assets = min(short, s.assets);
    used.push({ ...s, assets });
    short -= assets;
  }
  return used;
}

/** What several vaults could pay out together. Two vaults cannot both take the same market's cash. */
export function jointReach(all: Exits[]): bigint {
  const markets = new Map<Hex, { unborrowed: bigint; position: bigint }>();
  let total = 0n;
  for (const e of all) {
    if (!e.markets.length) {
      total += e.reach;
      continue;
    }
    total += e.idle;
    for (const m of e.markets) {
      if (!m.normal && m.penalty !== 0n) continue;
      const seen = markets.get(m.id);
      markets.set(m.id, { unborrowed: m.unborrowed, position: (seen?.position ?? 0n) + m.position });
    }
  }
  for (const m of markets.values()) total += min(m.unborrowed, m.position);
  return total;
}
