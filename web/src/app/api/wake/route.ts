import { createWalletClient, http, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { z } from "zod";
import { visitAloud } from "@/lib/agent";
import { atlantic } from "@/lib/chains";
import { deployment, rpcUrl } from "@/lib/deployment";
import { allowed, anthropic, chain, isTreasury, modelIsOn, ownAgent, refuse } from "@/lib/server";
import { lines } from "@/lib/stream";
import { decide } from "@/lib/treasurer";
import { servedBy } from "@/lib/treasury";

export const maxDuration = 300;

const Body = z.object({ treasury: z.string() });

/** Asks the agent to look at a treasury now instead of on its next round. It decides for itself whether there is anything to do. */
export async function POST(request: Request) {
  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return refuse(404, "There is no such treasury.");
  const own = ownAgent(request, body.data.treasury);
  if (own) return own({ treasury: body.data.treasury });
  const key = process.env.AGENT_KEY as Hex | undefined;
  if (!key) return refuse(503, "The agent runs elsewhere and comes by on its own schedule.");
  if (!await isTreasury(body.data.treasury)) return refuse(404, "There is no such treasury.");
  if (!allowed(request, "wake", 4, 10)) return refuse(429, "The agent was just asked to look. Give it a few minutes.");
  const address = body.data.treasury as Address;
  const account = privateKeyToAccount(key);
  if (!await servedBy(chain, deployment, account.address, address)) return refuse(409, "This treasury has another agent, or a vault our agent does not know.");

  return lines(async (send) => {
    await visitAloud({
      client: chain, deployment, restHours: 0, // whoever asks gets an answer, and the limit above keeps the cost down
      wallet: createWalletClient({ account, chain: atlantic, transport: http(rpcUrl) }),
      think: modelIsOn ? decide.bind(null, anthropic()) : null,
      report: () => {},
    }, address, send);
  });
}
