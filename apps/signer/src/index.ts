/**
 * StrikePulse signer worker (Node.js / TypeScript, MUST be CommonJS).
 *
 * @anchor-lang/core is CJS — Node ESM fails to import BN. This package is
 * `"type": "commonjs"` and tsconfig uses `"module": "commonjs"`. Do NOT
 * convert it to ESM.
 *
 * Responsibilities (build sprint 6-8 Dec 2026):
 * - createMarket: open a rolling binary strike market via PmAmmClient.
 * - resolveMarket: resolve a market at endTs using the Pyth Hermes proof
 *   fetched by the FastAPI verifier (audit proof stored in the API db).
 *
 * Pitfalls (see docs/BUILD-SPEC.md):
 * - createMarket / depositLiquidity use HUMAN USDC units (50 = 50 USDC);
 *   swap / redeemPair use RAW 6-decimal units (5_000_000 = 5 USDC).
 * - Never use estimateSwapOutput for quotes — always quoteSwap().
 */

import "dotenv/config";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";

// Program ID is IDENTICAL on devnet and mainnet. Default cluster is DEVNET.
export const PREDICT_PROGRAM_ID = new PublicKey(
  "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y",
);

export const DEVNET_MOCK_USDC_MINT = new PublicKey(
  "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ",
);

export const MAINNET_USDC_MINT = new PublicKey(
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
);

const CLUSTER = process.env.SOLANA_CLUSTER === "mainnet" ? "mainnet" : "devnet";
const RPC_URL =
  process.env.SOLANA_RPC_URL ??
  (CLUSTER === "mainnet"
    ? "https://api.mainnet-beta.solana.com"
    : "https://api.devnet.solana.com");

async function main(): Promise<void> {
  const connection = new Connection(RPC_URL, "confirmed");
  const payer = process.env.SIGNER_KEYPAIR_PATH
    ? Keypair.fromSecretKey(
        Buffer.from(
          JSON.parse(
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            require("fs").readFileSync(process.env.SIGNER_KEYPAIR_PATH, "utf8"),
          ) as number[],
        ),
      )
    : Keypair.generate();

  console.log(`StrikePulse signer worker — cluster=${CLUSTER}`);
  console.log(`Program: ${PREDICT_PROGRAM_ID.toBase58()}`);
  console.log(`Payer: ${payer.publicKey.toBase58()}`);
  console.log("Sprint wiring (6-8 Dec): createMarket + resolveMarket via PmAmmClient.fromProvider.");
  void connection;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
