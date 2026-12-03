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
              <WalletButtons />
            </div>
          </header>
          {children}
        </SolanaProviders>
      </body>
    </html>
  );
}
