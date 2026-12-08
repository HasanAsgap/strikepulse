/**
 * pm-AMM client factories for StrikePulse (browser + server).
 *
 * - `readOnlyClient()` — no signer; lists markets, reads prices.
 * - `burnerClient(kp)` — signs with a devnet burner keypair (1-tap UX).
 *
 * Cluster is DEVNET by default and mainnet ONLY when
 * NEXT_PUBLIC_SOLANA_CLUSTER=mainnet is set explicitly. The program ID is
 * identical on both clusters, so the mint/RPC split is the only thing that
 * changes — and it is enforced here, in one place.
 */

import { Connection, PublicKey } from "@solana/web3.js";
import { AnchorProvider, Wallet } from "@anchor-lang/core";
import { PmAmmClient } from "@pm-amm/sdk";
import type { Keypair } from "@solana/web3.js";
import { CLUSTER, PREDICT_PROGRAM_ID, RPC_FALLBACK_URL, RPC_URL, USDC_MINT } from "./config";
import { keypairWallet } from "./burner";

export function getConnection(): Connection {
  return new Connection(RPC_URL, "confirmed");
}

/**
 * Ronde 10 — fallback RPC connection (Triton public devnet pool, keyless).
 * Used ONLY after the primary RPC fails transiently (see lib/blink.ts
 * withBlinkRpcRetry). Same commitment as the primary.
 */
export function getFallbackConnection(): Connection {
  return new Connection(RPC_FALLBACK_URL, "confirmed");
}

export function readOnlyClient(connection?: Connection): PmAmmClient {
  const conn = connection ?? getConnection();
  return PmAmmClient.readOnly(
    conn,
    new PublicKey(PREDICT_PROGRAM_ID),
    new PublicKey(USDC_MINT),
  );
}

export function burnerClient(connection: Connection, kp: Keypair): PmAmmClient {
  const provider = new AnchorProvider(connection, keypairWallet(kp), {
    commitment: "confirmed",
  });
  return PmAmmClient.fromProvider(
    provider,
    new PublicKey(PREDICT_PROGRAM_ID),
    new PublicKey(USDC_MINT),
  );
}

/** Signing client from any Anchor-compatible wallet (e.g. Phantom via adapter). */
export function walletClient(connection: Connection, wallet: Wallet): PmAmmClient {
  const provider = new AnchorProvider(connection, wallet, { commitment: "confirmed" });
  return PmAmmClient.fromProvider(
    provider,
    new PublicKey(PREDICT_PROGRAM_ID),
    new PublicKey(USDC_MINT),
  );
}

export { CLUSTER };
