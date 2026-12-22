import { modelIsOn, ownAgent } from "@/lib/server";

/** What the treasurer can do on this site: answer questions, and come over when it is asked to. */
export async function GET(request: Request) {
  const own = ownAgent(request, new URL(request.url).searchParams.get("treasury") ?? "") !== null;
  return Response.json({ talks: own || modelIsOn, comes: own || Boolean(process.env.AGENT_KEY) });
}
