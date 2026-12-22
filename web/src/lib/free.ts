// How much cash can leave a vault right now. Vaults do not agree on how to report this.
import { decodeAbiParameters, erc20Abi, keccak256, parseAbi, zeroAddress, type Address, type Hex, type PublicClient } from "viem";

const abi = parseAbi([
  "function freeLiquidity() view returns (uint256)",
  "function liquidityData() view returns (bytes)",
  "function liquidityAdapter() view returns (address)",
  "function morpho() view returns (address)",
  "function market(bytes32) view returns (uint128 supply, uint128 supplyShares, uint128 borrow, uint128 borrowShares, uint128 lastUpdate, uint128 fee)",
  "function position(bytes32, address) view returns (uint256 supplyShares, uint128 borrowShares, uint128 collateral)",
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

export type FreeCash = {
  free: bigint;
  /** Collateral of the Morpho market that pays withdrawals, when there is one. */
  collateral: Address | null;
};

/**
 * Demo vaults answer freeLiquidity(). A Morpho Vault V2 pays from idle cash, then from the one
 * market named in liquidityData, limited by that market's unborrowed cash and the vault's own
 * position in it. For any other vault only idle cash counts, which errs on the low side.
 */
export async function readFree(client: PublicClient, asset: Address, vault: Address, blockNumber?: bigint): Promise<FreeCash> {
  const [idle, own, adapter, data] = await client.multicall({
    blockNumber,
    contracts: [
      { address: asset, abi: erc20Abi, functionName: "balanceOf", args: [vault] },
      { address: vault, abi, functionName: "freeLiquidity" },
      { address: vault, abi, functionName: "liquidityAdapter" },
      { address: vault, abi, functionName: "liquidityData" },
    ],
  });
  // The token always answers, so a failure here is the network's and must not read as "no cash".
  if (idle.status === "failure") throw idle.error;
  if (own.status === "success") return { free: own.result, collateral: null };

  const idleOnly = { free: idle.result, collateral: null };
  if (adapter.status === "failure" || data.status === "failure") return idleOnly;
  if (adapter.result === zeroAddress || size(data.result) !== 160) return idleOnly;

  const id = keccak256(data.result);
  const [{ collateralToken }] = decodeAbiParameters(marketParams, data.result);
  const morpho = await client.readContract({ address: adapter.result, abi, functionName: "morpho", blockNumber });
  const [[supply, supplyShares, borrow], [shares]] = await client.multicall({
    blockNumber,
    allowFailure: false,
    contracts: [
      { address: morpho, abi, functionName: "market", args: [id] },
      { address: morpho, abi, functionName: "position", args: [id, adapter.result] },
    ],
  });
  const unborrowed = supply - borrow;
  const position = supplyShares === 0n ? 0n : (shares * supply) / supplyShares;
  return { free: idle.result + (unborrowed < position ? unborrowed : position), collateral: collateralToken };
}

const size = (hex: Hex) => (hex.length - 2) / 2;
