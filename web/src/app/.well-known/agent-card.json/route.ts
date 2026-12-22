import { deployment } from "@/lib/deployment";

/** Who this agent is, in the format of ERC-8004, so other agents can find it and check it. */
export async function GET(request: Request) {
  const site = new URL(request.url).origin;
  return Response.json({
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
    name: "Ballast Treasurer",
    description: "Runs a company's dollars on Pharos inside limits its owner set in a contract. It pays bills on their day, keeps cash within reach, places the rest in approved vaults and writes down the reason for every decision on chain.",
    image: `${site}/icon.png`,
    active: true,
    services: [
      { name: "web", endpoint: site },
      { name: "MCP", endpoint: `${site}/api/mcp`, version: "2026-07-28" },
      { name: "agentWallet", endpoint: `eip155:${deployment.chainId}:${deployment.agent}` },
    ],
    supportedTrust: ["reputation"],
  });
}
