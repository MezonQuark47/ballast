import { z } from "zod";
import { deployment } from "@/lib/deployment";
import { draft } from "@/lib/draft";
import { allowed, anthropic, chain, modelIsOn, refuse } from "@/lib/server";
import { readTreasury } from "@/lib/treasury";

export const maxDuration = 120;

const Body = z.object({ text: z.string().trim().min(10).max(2_000) });

/** Turns a few sentences about somebody's money into a treasury that is ready to check and open. */
export async function POST(request: Request) {
  if (!modelIsOn) return refuse(503, "This needs the model, and the site has no access to it yet. You can fill in the form yourself.");
  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return refuse(400, "Write two or three sentences about the money.");
  if (!allowed(request, "draft", 8, 60)) return refuse(429, "That was a lot of drafts. Try again in a few minutes.");
  if (!deployment.demo) return refuse(503, "The vaults cannot be read right now.");
  try {
    // The demo treasury approves every vault on offer, so reading it shows all of them.
    return Response.json(await draft(anthropic(), body.data.text, await readTreasury(chain, deployment, deployment.demo)));
  } catch (e) {
    console.error(e);
    return refuse(502, "The draft did not work out. Try again, or fill in the form yourself.");
  }
}
