// Enters the agent in Pharos's agent registry on Atlantic (ERC-8004), so other agents and apps can find it and check it.
// Usage: SITE=https://your-site node scripts/register.ts. Asks for the agent's key unless AGENT_KEY is set.
// Run it again after moving the site: it updates the entry instead of making a second one.
import { createPublicClient, createWalletClient, http, parseAbi, parseEventLogs, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { atlantic } from "../src/lib/chains.ts";
import { withBuffer } from "../src/lib/treasury.ts";
import { readKey } from "./key.ts";

const REGISTRY: Address = "0xF766d8B12d5A15A58cba4DCA51Cbb92F7f84a2BF";
const abi = parseAbi([
  "function register(string agentURI) returns (uint256)",
  "function setAgentURI(uint256 agentId, string newURI)",
  "function ownerOf(uint256 agentId) view returns (address)",
  "event Registered(uint256 indexed agentId, string agentURI, address indexed owner)",
]);

const site = process.env.SITE?.replace(/\/+$/, "");
if (!site?.startsWith("https://")) throw new Error("Set SITE to the address of the live site, such as https://example.com");
const uri = `${site}/.well-known/agent-card.json`;
const card = await fetch(uri).then((r) => (r.ok ? r.json() : null), () => null) as { name?: string } | null;
if (!card?.name) throw new Error(`There is no agent card at ${uri}. Put the site online first.`);

const account = privateKeyToAccount(await readKey("AGENT_KEY", console.log, "the agent's"));
const client = createPublicClient({ chain: atlantic, transport: http() });
const wallet = createWalletClient({ account, chain: atlantic, transport: http() });

const id = process.env.AGENT_ID ? BigInt(process.env.AGENT_ID) : null;
if (id !== null && await client.readContract({ address: REGISTRY, abi, functionName: "ownerOf", args: [id] }) !== account.address) {
  throw new Error(`Entry ${id} belongs to another address.`);
}
const call = id === null
  ? { address: REGISTRY, abi, functionName: "register", args: [uri] } as const
  : { address: REGISTRY, abi, functionName: "setAgentURI", args: [id, uri] } as const;
const gas = withBuffer(await client.estimateContractGas({ ...call, account } as Parameters<typeof client.estimateContractGas>[0]));
const hash = await wallet.writeContract({ ...call, gas } as Parameters<typeof wallet.writeContract>[0]);
const receipt = await client.waitForTransactionReceipt({ hash });
if (receipt.status !== "success") throw new Error(`The transaction failed: ${hash}`);
const entry = parseEventLogs({ abi, logs: receipt.logs, eventName: "Registered" })[0]?.args.agentId ?? id;
console.log(`${card.name} is entry ${entry} in the agent registry: ${uri}`);
console.log(`To change it later, run this again with AGENT_ID=${entry}`);
