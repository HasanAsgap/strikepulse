/**
 * Server-only helpers for StrikePulse API routes (Node runtime).
 *
 * The builder keypair is the authority that creates rolling markets and
 * resolves them. It is NEVER committed: it comes from env
 * BUILDER_KEYPAIR_JSON (JSON array of secret-key bytes, e.g. a GitHub Secret
 * or Vercel env var) or, locally, from SIGNER_KEYPAIR_PATH (a gitignored
 * JSON file). This is a DEVNET-ONLY keypair; it must never be reused on
 * mainnet.
 *
 * IMPORTANT: these helpers import Node-only modules — use only from API
 * routes with `export const runtime = "nodejs"`, never from client code.
 */

import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { AnchorProvider, Wallet } from "@anchor-lang/core";
import { PmAmmClient } from "@pm-amm/sdk";
import { readFileSync } from "fs";
import { CLUSTER, PREDICT_PROGRAM_ID, RPC_URL, USDC_MINT } from "./config";

export function getBuilderKeypair(): Keypair {
  const json = process.env.BUILDER_KEYPAIR_JSON;
  if (json) {
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(json) as number[]));
  }
  const path = process.env.SIGNER_KEYPAIR_PATH;
  if (path) {
    return Keypair.fromSecretKey(
      Uint8Array.from(JSON.parse(readFileSync(path, "utf8")) as number[]),
    );
  }
  throw new Error(
    "no builder keypair: set BUILDER_KEYPAIR_JSON or SIGNER_KEYPAIR_PATH",
  );
}

export function getServerConnection(): Connection {
  return new Connection(process.env.SOLANA_RPC_URL ?? RPC_URL, "confirmed");
}

export function getBuilderClient(): { client: PmAmmClient; keypair: Keypair } {
  const keypair = getBuilderKeypair();
  const connection = getServerConnection();
  const provider = new AnchorProvider(connection, new Wallet(keypair), {
    commitment: "confirmed",
  });
  const client = PmAmmClient.fromProvider(
    provider,
    new PublicKey(PREDICT_PROGRAM_ID),
    new PublicKey(USDC_MINT),
  );
  return { client, keypair };
}

export function requireCronSecret(req: Request): boolean {
  // GitHub Actions / manual triggers send the shared secret so random
  // internet callers can't make the builder spend devnet funds.
  const secret = process.env.STRIKEPULSE_CRON_SECRET;
  if (!secret) return true; // no secret configured (local dev): allow
  const auth = req.headers.get("authorization") ?? "";
  return auth === `Bearer ${secret}`;
}

export { CLUSTER };
