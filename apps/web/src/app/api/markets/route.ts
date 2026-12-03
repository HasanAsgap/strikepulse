/**
 * GET /api/markets — live StrikePulse markets, read from chain.
 *
 * Reads ALL pm-AMM markets in one batched call and filters to the ones our
 * builder authority created (name pattern "SOL > 212.00 @ <ISO>"). No
 * database, no cache — the chain is the source of truth. Poll no faster
 * than every 15 s (public devnet RPC rate-limits).
 */
import { NextResponse } from "next/server";
import { readOnlyClient } from "@/lib/client";
import { isStrikePulseMarket, toListedMarket } from "@/lib/markets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const client = readOnlyClient();
    const all = await client.fetchAllMarkets(443);
    const builder = process.env.NEXT_PUBLIC_BUILDER_PUBKEY ?? "";
    const listed = all
      .filter(({ account }) => isStrikePulseMarket(account, builder || undefined))
      .map(({ publicKey, account }) =>
        toListedMarket(account, publicKey.toBase58(), account.marketId.toNumber()),
      )
      .filter((m): m is NonNullable<typeof m> => m !== null)
      .sort((a, b) => b.endTs - a.endTs);
    return NextResponse.json({ ok: true, count: listed.length, markets: listed });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: msg }, { status: 502 });
  }
}
