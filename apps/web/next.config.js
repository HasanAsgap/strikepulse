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
};

module.exports = nextConfig;
