"use client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { createConfig, http, mock, WagmiProvider } from "wagmi";
import { atlantic } from "@/lib/chains";

// Local mode talks to Anvil and signs with its first unlocked account. Real wallets stay out of it. Never set it in production.
const local = process.env.NEXT_PUBLIC_LOCAL === "1";
const localRpc = "http://127.0.0.1:8545";
const chain = local ? { ...atlantic, rpcUrls: { default: { http: [localRpc] } } } : atlantic;

export const config = createConfig({
  chains: [chain],
  // Browser wallets announce themselves (EIP-6963). A generic injected connector would pick whichever
  // extension grabbed window.ethereum first.
  connectors: local ? [mock({ accounts: ["0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"] })] : [],
  multiInjectedProviderDiscovery: !local,
  transports: { [atlantic.id]: http(local ? localRpc : undefined) },
  pollingInterval: 2_000,
  ssr: true,
});

export function Providers({ children }: { children: React.ReactNode }) {
  const [queries] = useState(() => new QueryClient());
  return (
    <WagmiProvider config={config}>
      <QueryClientProvider client={queries}>{children}</QueryClientProvider>
    </WagmiProvider>
  );
}
