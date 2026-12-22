// What the API routes share: the chain, the model and who may ask how often.
import Anthropic from "@anthropic-ai/sdk";
import { createPublicClient, http, isAddress, type Address, type PublicClient } from "viem";
import { factoryAbi } from "./abi.ts";
import { atlantic } from "./chains.ts";
import { deployment, rpcUrl } from "./deployment.ts";

export const chain = createPublicClient({
  chain: atlantic, transport: http(rpcUrl, { timeout: 15_000, retryCount: 2 }), pollingInterval: 1_000, batch: { multicall: true },
}) as PublicClient;

/** The model costs money, so it is off until somebody sets credentials. */
export const modelIsOn = Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_PROFILE);
let shared: Anthropic | null = null;
export const anthropic = () => (shared ??= new Anthropic({ maxRetries: 2, timeout: 120_000 }));

let implementation: Promise<Address> | null = null;
/** True for a treasury our factory opened. Every one of them is the same minimal copy of one contract. */
export async function isTreasury(address: unknown): Promise<boolean> {
  if (typeof address !== "string" || !isAddress(address)) return false;
  implementation ??= chain.readContract({ address: deployment.factory, abi: factoryAbi, functionName: "implementation" });
  const target = await implementation.catch((e) => {
    implementation = null;
    throw e;
  });
  const code = await chain.getCode({ address });
  return code?.toLowerCase() === `0x363d3d373d3d3d363d73${target.slice(2).toLowerCase()}5af43d82803e903d91602b57fd5bf3`;
}

const seen = new Map<string, number[]>();
/**
 * Counts calls per visitor and for everybody together. It lives in this server's memory, so it slows abuse down but does
 * not stop it. The spending limit in the Anthropic Console is what does.
 */
export function allowed(request: Request, what: string, perVisitor: number, forAll: number, minutes = 10): boolean {
  const now = Date.now();
  const visitor = request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
  const take = (key: string, most: number) => {
    const recent = (seen.get(key) ?? []).filter((t) => now - t < minutes * 60_000);
    if (recent.length >= most) return false;
    seen.set(key, [...recent, now]);
    return true;
  };
  if (seen.size > 5_000) seen.clear();
  return take(`${what} ${visitor}`, perVisitor) && take(what, forAll);
}

const HERE = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
/** True for a page of this site that is open on this very computer. Another site cannot fake it, and neither can a visitor behind a tunnel. */
export const fromHere = (h: Headers) => HERE.test(h.get("host") ?? "") && h.get("sec-fetch-site") === "same-origin"
  && (h.get("x-forwarded-for") ?? "").split(",").every((a) => /^(::1|(::ffff:)?127\.0\.0\.1)?$/.test(a.trim()));

/**
 * The owner's own agent, when it has opened this site on its computer (npm run treasurer). It looks after one treasury and
 * answers only to that computer, because it may be thinking on its owner's Claude plan.
 */
export function ownAgent(request: Request, treasury: string): ((body: object) => Promise<Response>) | null {
  const door = process.env.AGENT_DOOR;
  if (!door || !fromHere(request.headers) || treasury.toLowerCase() !== process.env.TREASURY?.toLowerCase()) return null;
  return async (body) => {
    const reply = await fetch(door, { method: "POST", body: JSON.stringify(body), cache: "no-store" });
    return new Response(reply.body, { status: reply.status, headers: { "content-type": reply.headers.get("content-type")!, "cache-control": "no-store" } });
  };
}

export const refuse = (status: number, text: string) => Response.json({ error: text }, { status });
