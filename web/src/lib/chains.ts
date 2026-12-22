import { defineChain } from "viem";

export const pharos = defineChain({
  id: 1672,
  name: "Pharos",
  nativeCurrency: { name: "PROS", symbol: "PROS", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc.pharos.xyz"] } },
  blockExplorers: { default: { name: "Pharosscan", url: "https://www.pharosscan.xyz" } },
  contracts: { multicall3: { address: "0xcA11bde05977b3631167028862bE2a173976CA11" } },
});

export const atlantic = defineChain({
  id: 688689,
  name: "Pharos Atlantic",
  nativeCurrency: { name: "PHRS", symbol: "PHRS", decimals: 18 },
  rpcUrls: { default: { http: ["https://atlantic.dplabs-internal.com"] } },
  blockExplorers: { default: { name: "Pharosscan", url: "https://atlantic.pharosscan.xyz" } },
  contracts: { multicall3: { address: "0xcA11bde05977b3631167028862bE2a173976CA11" } },
  testnet: true,
});

export function chainById(id: number) {
  const chain = [pharos, atlantic].find((c) => c.id === id);
  if (!chain) throw new Error(`Unknown chain ${id}`);
  return chain;
}
