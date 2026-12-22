import { z } from "zod";
import { openDesk, talk } from "@/lib/chat";
import { deployment } from "@/lib/deployment";
import { allowed, anthropic, chain, isTreasury, modelIsOn, ownAgent, refuse } from "@/lib/server";
import { lines } from "@/lib/stream";

export const maxDuration = 120;

const Body = z.object({
  treasury: z.string(),
  turns: z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().trim().min(1).max(3_000) })).min(1).max(20),
});

/** One question to the treasurer. The answer comes back line by line. */
export async function POST(request: Request) {
  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success || body.data.turns.at(-1)!.role !== "user") return refuse(400, "That message is empty or too long.");
  const { treasury, turns } = body.data;
  const own = ownAgent(request, treasury);
  if (own) return own({ treasury, turns });
  if (!modelIsOn) return refuse(503, "The treasurer cannot talk yet. The site has no access to the model.");
  if (!allowed(request, "ask", 15, 90)) return refuse(429, "That was a lot of questions. Try again in a few minutes.");
  if (!await isTreasury(treasury)) return refuse(404, "There is no such treasury.");
  return lines(async (send) => talk(anthropic(), turns, await openDesk(chain, deployment, treasury as `0x${string}`), send));
}
