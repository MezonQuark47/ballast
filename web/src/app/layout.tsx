import type { Metadata } from "next";
import { Mona_Sans } from "next/font/google";
import Link from "next/link";
import "./globals.css";

const mona = Mona_Sans({ subsets: ["latin"], variable: "--font" });

export const metadata: Metadata = {
  title: "Ballast: earn on idle USDC, keep a way out",
  description: "A treasury contract on Pharos. You set the limits, an agent moves the cash between vaults, and only you can withdraw.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={mona.variable}>
      <body>
        <header className="top">
          <Link href="/" className="mark">
            <svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="14.2" /><path d="M1.2 18.5a15 15 0 0 0 29.6 0z" /><path className="wet" d="M2.4 12.5a14.2 14.2 0 0 0-.5 5h28.2a14.2 14.2 0 0 0-.5-5z" /></svg>
            Ballast
          </Link>
          <nav>
            <Link href="/#limits">Limits</Link>
            <Link href="/#drill">Drill</Link>
            <Link href="/#vaults">Vaults</Link>
            <Link href="/treasury" className="btn">Treasury</Link>
          </nav>
        </header>
        {children}
      </body>
    </html>
  );
}
