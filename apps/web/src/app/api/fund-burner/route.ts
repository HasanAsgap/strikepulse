/**
 * POST /api/fund-burner — starter devnet SOL for a fresh burner wallet.
 *
 * When the pm-AMM faucet is capped, a brand-new burner holds 0 SOL and
 * every swap fails simulation ("This account may not be used to pay
 * transaction fees"). This route transfers 0.02 devnet SOL from the builder
 * wallet so the burner can pay fees. SOL ONLY — mUSDC still comes from the
 * pm-AMM faucet (the builder's mUSDC balance is far too small to fund
 * every visitor).
 *
 * Safety: per-wallet 1/day, per-IP 10/hour, global 50/day (= 1 SOL/day
 * max) — see lib/relayer-limit. The builder keypair comes from env
 * BUILDER_KEYPAIR_JSON (Vercel env var / GitHub Secret); without it the
 * route answers 503 honestly instead of failing silently. The keypair is
 * never logged. Devnet only.
 */
import { NextResponse } from "next/server";
import {
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import { getBuilderKeypair, getServerConnection } from "@/lib/server";
import {
  checkFundLimit,
  FUND_LIMITS,
  type FundAttempt,
} from "@/lib/relayer-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** In-memory funding ledger (per server instance; best-effort on serverless). */
const attempts: FundAttempt[] = [];

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ funded: false, reason: "invalid JSON body" }, { status: 400 });
  }
  const wallet = (body as { wallet?: unknown })?.wallet;
  if (typeof wallet !== "string") {
    return NextResponse.json({ funded: false, reason: "wallet is required" }, { status: 400 });
  }
  let owner: PublicKey;
  try {
    owner = new PublicKey(wallet);
  } catch {
    return NextResponse.json({ funded: false, reason: "invalid wallet address" }, { status: 400 });
  }
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const decision = checkFundLimit(attempts, wallet, ip, Date.now());
  if (!decision.allowed) {
    return NextResponse.json(
      {
        funded: false,
        reason: decision.reason,
        retryAfterSecs: decision.retryAfterSecs,
      },
      { status: 429 },
    );
  }
  let keypair;
  try {
    keypair = getBuilderKeypair();
  } catch {
    return NextResponse.json(
      {
        funded: false,
        reason:
          "relayer not configured: BUILDER_KEYPAIR_JSON is not set on the server",
      },
      { status: 503 },
    );
  }
  try {
    const connection = getServerConnection();
    const tx = new Transaction().add(
      SystemProgram.transfer({
        fromPubkey: keypair.publicKey,
        toPubkey: owner,
        lamports: Math.round(FUND_LIMITS.amountSol * LAMPORTS_PER_SOL),
      }),
    );
    const signature = await sendAndConfirmTransaction(connection, tx, [keypair]);
    attempts.push({ wallet, ip, atMs: Date.now() });
    return NextResponse.json({
      funded: true,
      signature,
      usdc: 0,
      sol: FUND_LIMITS.amountSol,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json(
      { funded: false, reason: `transfer failed: ${msg}` },
      { status: 502 },
    );
  }
}
