import type { Metadata } from "next";
import "./globals.css";
import { SolanaProviders, WalletButtons } from "@/components/providers";

export const metadata: Metadata = {
  description:
    "Zero-Liquidation Rolling Crypto Price-Strike Markets with Verifiable Pyth Auto-Resolution on PREDICT pm-AMM.",
  title: "StrikePulse — Zero-Liquidation Price-Strike Markets",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>
        <SolanaProviders>
          <header className="border-b border-zinc-800 bg-zinc-950">
            <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-3">
              <a href="/" className="text-lg font-bold text-white">
                StrikePulse <span className="text-xs font-normal text-zinc-500">devnet</span>
              </a>
              <nav className="flex items-center gap-4 text-sm">
                <a
                  href="https://github.com/HasanAsgap/strikepulse"
                  target="_blank"
                  rel="noreferrer"
                  className="text-zinc-400 hover:text-white"
                >
                  GitHub
                </a>
                <a
                  href="https://youtu.be/9L8jNTSxW8k"
                  target="_blank"
                  rel="noreferrer"
                  className="text-zinc-400 hover:text-white"
                >
                  Pitch video
                </a>
                <a
                  href="https://strikepulse.vercel.app/api/actions/trade"
                  target="_blank"
                  rel="noreferrer"
                  className="text-zinc-400 hover:text-white"
                >
                  Blink
                </a>
                <WalletButtons />
              </nav>
            </div>
          </header>
          {children}
          <footer className="border-t border-zinc-800 bg-zinc-950">
            <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-6 py-4 text-sm text-zinc-500">
              <span>StrikePulse — Solana devnet demo. No mainnet funds.</span>
              <span className="flex gap-4">
                <a
                  href="https://github.com/HasanAsgap/strikepulse"
                  target="_blank"
                  rel="noreferrer"
                  className="hover:text-white"
                >
                  GitHub
                </a>
                <a
                  href="https://youtu.be/9L8jNTSxW8k"
                  target="_blank"
                  rel="noreferrer"
                  className="hover:text-white"
                >
                  Pitch video
                </a>
                <a
                  href="https://strikepulse.vercel.app/api/actions/trade"
                  target="_blank"
                  rel="noreferrer"
                  className="hover:text-white"
                >
                  Trade via Blink
                </a>
              </span>
            </div>
          </footer>
        </SolanaProviders>
      </body>
    </html>
  );
}
