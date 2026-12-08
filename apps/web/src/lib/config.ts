// StrikePulse shared on-chain constants.
// WARNING: Program ID is IDENTICAL on devnet and mainnet. Mint/RPC config is
// split strictly per cluster and the default is DEVNET. Mainnet only when
// explicitly enabled via NEXT_PUBLIC_SOLANA_CLUSTER=mainnet.

export const PREDICT_PROGRAM_ID =
  "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y";

export const DEVNET_MOCK_USDC_MINT =
  "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ";

export const MAINNET_USDC_MINT =
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

export type Cluster = "devnet" | "mainnet";

export const CLUSTER: Cluster =
  process.env.NEXT_PUBLIC_SOLANA_CLUSTER === "mainnet"
    ? "mainnet"
    : "devnet";

export const USDC_MINT =
  CLUSTER === "mainnet" ? MAINNET_USDC_MINT : DEVNET_MOCK_USDC_MINT;

export const RPC_URL =
  process.env.NEXT_PUBLIC_SOLANA_RPC_URL ??
  (CLUSTER === "mainnet"
    ? "https://api.mainnet-beta.solana.com"
    : "https://api.devnet.solana.com");

// Ronde 10 — fallback RPC for Blink (POST /api/actions/trade resilience).
// The devnet RPC sometimes rate-limits Vercel egress with an empty error
// (intermittent 502 on POST). Verified keyless 8 Des 2026: Triton's public
// devnet pool answers getHealth/getSlot/getAccountInfo/getLatestBlockhash
// with ~1s latency. Primary stays api.devnet.solana.com — this is ONLY the
// fallback tried after the primary fails transiently (see lib/blink.ts).
export const RPC_FALLBACK_URL =
  process.env.NEXT_PUBLIC_SOLANA_RPC_FALLBACK_URL ??
  (CLUSTER === "mainnet"
    ? "https://api.mainnet-beta.solana.com"
    : "https://devnet.rpcpool.com");

// Rolling market durations offered in the UI (seconds). On-chain minimum: 300.
export const MARKET_DURATIONS = [900, 3600, 86400] as const;
// JUP feed is configured in lib/pyth.ts but NOT in this list — no JUP market
// exists yet. Enable only after the first SOL/BTC/ETH end-to-end run succeeds.
export const MARKET_ASSETS = ["SOL", "BTC", "ETH"] as const;

// pm-AMM fee (2%) — used by quoteSwap(); never use estimateSwapOutput.
export const PM_AMM_FEE_BPS = 200;
