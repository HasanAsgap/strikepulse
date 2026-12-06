/**
 * GET /api/proof/<marketId>/verify — server-side live Hermes re-verification.
 *
 * The browser used to call hermes.pyth.network directly, which answers 401
 * without a Pyth API key (required since 26 Aug 2026) — so the "Verify Live
 * with Pyth Hermes" button always failed in production. This route fetches
 * the same price update server-side with the Pyth API key
 * (Authorization: Bearer $PYTH_API_KEY) and compares it field by field
 * against the recorded proof values (feedId, publishTime, rawPrice, expo,
 * vaa) using lib/verify-hermes — the same honesty rules: MATCH only when
 * every comparable field matches AND the VAA was recorded and matches;
 * PARTIAL when the fields match but no VAA was recorded; MISMATCH on any
 * differing comparable field.
 *
 * Without PYTH_API_KEY on the server the route answers 503 honestly
 * instead of faking a result. Query params carry the recorded values (the
 * proof page already has them); marketId in the path is namespacing only.
 */
import { NextResponse } from "next/server";
import {
  compareHermesUpdate,
  hermesPriceUrl,
  parseHermesPriceResponse,
} from "@/lib/verify-hermes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const feedId = url.searchParams.get("feedId") ?? "";
  const publishTime = Number(url.searchParams.get("publishTime"));
  const rawPrice = url.searchParams.get("rawPrice") ?? "";
  const expo = Number(url.searchParams.get("expo"));
  const vaaParam = url.searchParams.get("vaa");
  const vaa = vaaParam ? vaaParam : undefined;
  if (
    !/^[0-9a-f]{64}$/.test(feedId) ||
    !Number.isFinite(publishTime) ||
    publishTime <= 0 ||
    rawPrice === "" ||
    !Number.isFinite(expo)
  ) {
    return NextResponse.json(
      { error: "feedId, publishTime, rawPrice and expo are required" },
      { status: 400 },
    );
  }
  const apiKey = process.env.PYTH_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      {
        error:
          "live verification unavailable: PYTH_API_KEY is not configured on the server",
      },
      { status: 503 },
    );
  }
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    let res: Response;
    try {
      res = await fetch(hermesPriceUrl(feedId, publishTime), {
        signal: controller.signal,
        headers: { authorization: `Bearer ${apiKey}` },
      });
    } finally {
      clearTimeout(timeout);
    }
    if (!res.ok) {
      const body = (await res.text()).slice(0, 200);
      return NextResponse.json(
        { error: `Hermes returned HTTP ${res.status}${body ? `: ${body}` : ""}` },
        { status: 502 },
      );
    }
    const live = parseHermesPriceResponse(await res.json());
    const comparison = compareHermesUpdate(
      { feedId, publishTime, rawPrice, expo, vaa },
      live,
    );
    return NextResponse.json({
      verdict: comparison.verdict,
      fields: comparison.fields,
    });
  } catch (e) {
    const msg =
      e instanceof Error && e.name === "AbortError"
        ? "Hermes request timed out after 15 s."
        : e instanceof Error
          ? e.message
          : String(e);
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
