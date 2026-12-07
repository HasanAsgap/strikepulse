/**
 * GET /api/perps — live perps market data (OKX mark price, funding rate,
 * open interest) for SOL / BTC / ETH, plus the hedge-simulator contract.
 *
 * Query: ?asset=SOL (default: all three). Unknown asset -> 400.
 *
 * Response: { assets, source, stale, cachedAt, okx, hedgeSimulator, note }.
 * `source: "okx"` = live, `"cache"` = last-known-good (stale: true),
 * `"none"` = nothing available. The hedge simulator itself is pure math
 * in lib/perps.ts — this endpoint serves its live inputs, never a trade.
 * Poll no faster than every 30 s.
 */
import { NextResponse } from "next/server";
import { getPerpsSnapshot, PERPS_ASSETS, type PerpsAsset } from "@/lib/perps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const raw = searchParams.get("asset");
    let assets: PerpsAsset[] | undefined;
    if (raw !== null) {
      const upper = raw.toUpperCase();
      if (!(PERPS_ASSETS as readonly string[]).includes(upper)) {
        return NextResponse.json(
          { error: `unknown asset "${raw}"; use one of ${PERPS_ASSETS.join(", ")}` },
          { status: 400 },
        );
      }
      assets = [upper as PerpsAsset];
    }
    const snapshot = await getPerpsSnapshot(assets ? { assets } : undefined);
    return NextResponse.json(snapshot, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json(
      {
        assets: [],
        source: "none",
        stale: false,
        cachedAt: null,
        okx: { ok: false, count: 0, error: msg },
        hedgeSimulator: {
          label: "SIMULATION — not a real perp trade",
          module: "apps/web/src/lib/perps.ts",
          functions: ["computeHedge", "simulateHedge", "suggestHedgeDirection"],
        },
        note: "Perps feed unavailable.",
      },
      { status: 502 },
    );
  }
}
