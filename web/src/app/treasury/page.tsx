import type { Metadata } from "next";
import { Providers } from "@/components/Providers";
import { Desk } from "@/components/Desk";

export const metadata: Metadata = { title: "Your treasury | Ballast" };

export default function TreasuryPage() {
  return <Providers><Desk /></Providers>;
}
