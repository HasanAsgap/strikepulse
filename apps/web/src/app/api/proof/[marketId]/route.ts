/**
 * GET /api/proof/<marketId> — public Pyth audit proof for a resolved market.
 *
 * Serves the committed proofs/<marketId>.json (price + VAA at endTs, side,
 * resolve signature). Anyone can re-verify it against hermes.pyth.network.
 */
import { NextResponse } from "next/server";
import { readFileSync } from "fs";
import { join } from "path";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: { marketId: string } }) {
  const id = Number(params.marketId);
  if (!Number.isInteger(id) || id < 0) {
    return NextResponse.json({ ok: false, error: "invalid marketId" }, { status: 400 });
  }
  try {
    const raw = readFileSync(join(process.cwd(), "proofs", `${id}.json`), "utf8");
    return NextResponse.json(JSON.parse(raw) as unknown);
  } catch {
    return NextResponse.json(
      { ok: false, error: "proof not found (market may not be resolved yet)" },
      { status: 404 },
    );
  }
}
