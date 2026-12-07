/**
 * GET /api/proof/<marketId> — public Pyth audit proof for a resolved market.
 *
 * Serves the committed proofs/<marketId>.json (price + feed account + resolve
 * transaction — the price, the feed account, and the transaction; there is
 * NO VAA in any proof today, Hermes needs a Pyth API key we do not have).
 *
 * Loading lives in lib/load-proof (shared with the verify route since
 * ronde 6, so /api/proof/<id>/verify can fall back to the stored proof
 * server-side instead of demanding the values as query params).
 */
import { NextResponse } from "next/server";
import { isE2eDoc, loadProof, normaliseE2e } from "@/lib/load-proof";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: { marketId: string } }) {
  const id = Number(params.marketId);
  if (!Number.isInteger(id) || id < 0) {
    return NextResponse.json({ ok: false, error: "invalid marketId" }, { status: 400 });
  }
  const doc = await loadProof(id);
  if (!doc) {
    return NextResponse.json(
      { ok: false, error: "proof not found (market may not be resolved yet)" },
      { status: 404 },
    );
  }
  if (isE2eDoc(doc)) return NextResponse.json(normaliseE2e(doc));
  return NextResponse.json(doc);
}
