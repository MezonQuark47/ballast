// The browser's own line to the testnet.
import { createPublicClient, http, type PublicClient } from "viem";
import { atlantic } from "./chains.ts";
import { rpcUrl } from "./deployment.ts";

export const siteClient = createPublicClient({
  chain: atlantic, transport: http(rpcUrl, { timeout: 12_000, retryCount: 1 }), batch: { multicall: true },
}) as PublicClient;
