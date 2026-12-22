import type { Metadata } from "next";
import { Barlow, Barlow_Condensed } from "next/font/google";
import Link from "next/link";
import "./globals.css";

const body = Barlow({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-body" });
const display = Barlow_Condensed({ subsets: ["latin"], weight: ["500", "600", "700"], variable: "--font-display" });

export const metadata: Metadata = {
  title: "Ballast: a rule-bound treasury for USDC on Pharos",
  description: "Put idle USDC to work in Pharos vaults. You set the limits, the contract enforces them, an agent does the moving.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${body.variable} ${display.variable}`}>
      <body>
        <header className="bar">
          <Link href="/" className="mark">
            <svg viewBox="0 0 32 32" aria-hidden="true"><path d="M3 4h26v12c0 7-5 12-13 12S3 23 3 16z" fill="var(--hull)" /><path d="M3 4h26v7H3z" fill="var(--ink)" /><path d="M3 11h26" stroke="#fff" strokeWidth="1.6" /></svg>
            Ballast
          </Link>
          <nav>
            <Link href="/#vaults">Live vaults</Link>
            <Link href="/#rules">How it works</Link>
            <Link href="/treasury" className="btn small">Open treasury</Link>
          </nav>
        </header>
        {children}
      </body>
    </html>
  );
}
