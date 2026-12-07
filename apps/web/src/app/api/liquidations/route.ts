/**
 * GET /api/liquidations — real perps liquidation events (mainnet read-only
 * reference for the devnet StrikePulse demo), with per-source status and a
 * persistent last-known-good fallback (Vercel KV -> Blob -> memory).
 *
 * Response: { liquidations, source, stale, cachedAt, counts, sources,
 * cache, note }. `stale: true` means both live sources failed and the
 * payload is cached. Poll no faster than every 30 s.
 */
import { NextResponse } from "next/server";
import { getLiquidations } from "@/lib/liquidations";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const result = await getLiquidations();
    return NextResponse.json(result, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json(
      {
        liquidations: [],
        source: "none",
        stale: false,
        cachedAt: null,
        counts: { total: 0, byVenue: {}, byAsset: {} },
        sources: {
          okx: { ok: false, count: 0, error: msg },
          binance: { ok: false, count: 0, error: msg },
        },
        cache: "none",
        note: "Liquidations feed unavailable.",
      },
      { status: 502 },
    );
  }
}
