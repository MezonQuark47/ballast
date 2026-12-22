import type { Metadata } from "next";
import { Adrift } from "@/site/Adrift";

export const metadata: Metadata = { title: "No such page" };

export default function NotFound() {
  return <Adrift title="Nothing floats here." text="This page does not exist, or it has moved." />;
}
