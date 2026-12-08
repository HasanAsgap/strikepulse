/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Single copy of @solana/web3.js is enforced by the workspace lockfile.
  // Do NOT add a second web3.js via a nested dependency.
  transpilePackages: ["@pm-amm/sdk"],
  webpack: (config) => {
    config.resolve.fallback = { ...config.resolve.fallback, fs: false };
    return config;
  },
  // Ronde 11 P0 #2 — Blink CORS. Solana Actions clients (dial.to, Phantom,
  // Solflare, X) fetch /actions.json and /api/actions/* cross-origin, so the
  // OPTIONS preflight must succeed and every response must carry CORS
  // headers — without them the Blink card fails before any trade is built.
  // Values mirror BLINK_CORS_HEADERS in src/lib/blink.ts (the route-level
  // source of truth); keep the two in sync.
  async headers() {
    const blinkCors = [
      { key: "Access-Control-Allow-Origin", value: "*" },
      { key: "Access-Control-Allow-Methods", value: "GET, POST, PUT, OPTIONS" },
      {
        key: "Access-Control-Allow-Headers",
        value:
          "Content-Type, Authorization, X-Action-Version, X-Blockchain-Ids, Solana-Client, Accept, Accept-Encoding, Accept-Language",
      },
      {
        key: "Access-Control-Expose-Headers",
        value: "X-Action-Version, X-Blockchain-Ids",
      },
      { key: "Access-Control-Max-Age", value: "86400" },
      { key: "X-Action-Version", value: "2.1.1" },
      // Solana devnet chain id — the demo cluster (see lib/config).
      { key: "X-Blockchain-Ids", value: "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1" },
    ];
    return [
      { source: "/actions.json", headers: blinkCors },
      { source: "/api/:path*", headers: blinkCors },
    ];
  },
};

module.exports = nextConfig;
