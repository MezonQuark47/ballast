// The deployment and the chain the agent's commands work on.
// DEPLOYMENT points at another deployment file, RPC_URL at another node.
import { readFileSync } from "node:fs";
import { createPublicClient, http, type PublicClient } from "viem";
import { chainById } from "../src/lib/chains.ts";
import type { Deployment } from "../src/lib/treasury.ts";

export const deployment = JSON.parse(
  readFileSync(process.env.DEPLOYMENT ?? new URL("../src/lib/deployment.json", import.meta.url), "utf8"),
) as Deployment;
if (!deployment.factory) throw new Error("No deployment found. Run npm run deploy first.");

export const chain = chainById(deployment.chainId);
export const transport = http(process.env.RPC_URL);
export const client = createPublicClient({ chain, transport, pollingInterval: 1_000 }) as PublicClient;
if ((await client.getChainId()) !== chain.id) throw new Error(`RPC is not ${chain.name}`);
