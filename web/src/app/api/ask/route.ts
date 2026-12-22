import { z } from "zod";
import { explain } from "@/lib/refusal";
import { talk } from "@/lib/chat";
import { deployment } from "@/lib/deployment";
import { situation } from "@/lib/facts";
import { readHistory } from "@/lib/history";
import { plan } from "@/lib/planner";
import { allowed, anthropic, chain, isTreasury, lines, modelIsOn, refuse } from "@/lib/server";
import { actCall, readDecisions, readTreasury, toCalls } from "@/lib/treasury";

export const maxDuration = 120;

const Body = z.object({
  treasury: z.string(),
  turns: z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().trim().min(1).max(3_000) })).min(1).max(20),
});

/** One question to the treasurer. The answer comes back line by line. */
export async function POST(request: Request) {
  if (!modelIsOn) return refuse(503, "The treasurer cannot talk yet. The site has no access to the model.");
  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success || body.data.turns.at(-1)!.role !== "user") return refuse(400, "That message is empty or too long.");
  if (!allowed(request, "ask", 15, 90)) return refuse(429, "That was a lot of questions. Try again in a few minutes.");
  const { treasury, turns } = body.data;
  if (!await isTreasury(treasury)) return refuse(404, "There is no such treasury.");

  return lines(async (send) => {
    const address = treasury as `0x${string}`;
    const [facts, recent] = await Promise.all([readTreasury(chain, deployment, address), readDecisions(chain, address, 4)]);
    const answer = talk(anthropic(), turns, {
      facts, recent, plan: plan(facts),
      look: (vault) => readHistory(chain, deployment.usdc, facts.vaults.find((v) => v.address === vault)!),
      prepare: async (d, reason) => {
        try {
          const calls = [...d.owner, ...await toCalls(chain, facts, d.actions)];
          await chain.estimateContractGas({ ...actCall(facts, situation(d.after), reason, calls), account: facts.owner });
          return { calls };
        } catch (e) {
          return { problem: explain(e) };
        }
      },
    });
    for await (const event of answer) send(event);
  });
}
