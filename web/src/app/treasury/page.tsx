import type { Metadata } from "next";
import { Desk } from "@/desk/Desk";
import { Providers } from "@/desk/Providers";
import { demoNow } from "@/lib/site";

export const metadata: Metadata = { title: "Your treasury" };

export default async function TreasuryPage() {
  return <Providers><Desk demo={await demoNow()} agentIsHere={Boolean(process.env.AGENT_KEY)} /></Providers>;
}
