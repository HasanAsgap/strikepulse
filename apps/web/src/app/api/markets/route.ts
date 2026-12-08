/**
 * GET /api/markets — live StrikePulse markets, served from a KV snapshot.
 *
 * Reads ALL pm-AMM markets in one batched call and filters to the ones our
 * builder authority created (name pattern "SOL > 212.00 @ <ISO>"). The chain
 * is the source of truth, but a full on-chain read takes 2.8-4.8 s on every
 * request (public devnet RPC), which blocked the homepage render (TTFB
 * 3-5 s). So the list is served from a Vercel KV snapshot
 * (lib/markets-snapshot.ts, stale-while-revalidate, 30 s fresh): the
 * snapshot is a real on-chain read at most ~60 s old, time-dependent
 * fields (secondsLeft, expired) are recomputed at serve time, and the
 * response carries cachedAt + stale so callers see the snapshot age.
 * Poll no faster than every 15 s (the homepage list already polls at
 * 15 s; each poll either hits the fast snapshot or triggers one
 * background refresh).
 */
import { NextResponse } from "next/server";
import { getMarketsSnapshot } from "@/lib/markets-snapshot";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const snap = await getMarketsSnapshot();
    return NextResponse.json({
      ok: true,
      count: snap.markets.length,
      markets: snap.markets,
      cachedAt: snap.cachedAt,
      stale: snap.stale,
      cache: snap.cache,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: msg }, { status: 502 });
  }
}
