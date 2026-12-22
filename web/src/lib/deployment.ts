import { zeroAddress, type Address } from "viem";
import saved from "./deployment.json" with { type: "json" };
import type { Deployment } from "./treasury.ts";

/** NEXT_PUBLIC_DEPLOYMENT holds another deployment file's contents, for trying the site on a local chain. */
const local = process.env.NEXT_PUBLIC_DEPLOYMENT;
// A file from before vaults had groups still opens the site.
export const deployment: Deployment = { groups: [], ...(local ? JSON.parse(local) : saved) };

/** The agent we run. Owners turn it on with a click and never handle a key. */
export const hostedAgent: Address | null = deployment.agent && deployment.agent !== zeroAddress ? deployment.agent : null;
export const rpcUrl = process.env.NEXT_PUBLIC_RPC_URL || undefined;
