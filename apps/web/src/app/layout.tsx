import type { Metadata } from "next";
import "./globals.css";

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
      <body>{children}</body>
    </html>
  );
}
