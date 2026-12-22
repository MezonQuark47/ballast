import type { Metadata } from "next";
import { Newsreader, Special_Gothic, Special_Gothic_Expanded_One } from "next/font/google";
import { Nav } from "@/site/Nav";
import { Stage } from "@/site/Stage";
import "./globals.css";

const display = Special_Gothic_Expanded_One({ weight: "400", subsets: ["latin"], variable: "--font-display", adjustFontFallback: false });
const text = Special_Gothic({ subsets: ["latin", "latin-ext"], axes: ["wdth"], variable: "--font-text", adjustFontFallback: false });
const water = Newsreader({ subsets: ["latin", "latin-ext"], style: ["normal", "italic"], axes: ["opsz"], variable: "--font-water" });

export const metadata: Metadata = {
  title: { default: "Ballast: an AI treasurer for company cash on Pharos", template: "%s | Ballast" },
  description: "It reads your instructions, pays the bills on their day and puts the rest of the USDC to work in real-world asset vaults on Pharos. A contract holds it to your limits, and only you can withdraw.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${text.variable} ${water.variable}`}>
      <body>
        <Stage />
        <Nav />
        {children}
      </body>
    </html>
  );
}
