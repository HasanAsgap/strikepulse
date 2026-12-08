/**
 * POST /api/roll — create the rolling markets for the current window.
 *
 * For each asset (SOL/BTC/ETH) × duration (15m/1h/24h): if no live
 * StrikePulse market exists for that pair, create one with the Pyth spot
 * price (rounded to a clean strike) and ROLLING_SEED_USDC of seed
 * liquidity. Called by the GitHub Actions scheduler every 5 minutes (and
 * manually for testing). Requires the builder keypair.
 *
 * Note: createMarket sets endTs = creation time + durationSecs, so a market
 * created mid-window ends mid-window. That is fine — markets roll
 * continuously; the name records the actual expiry.
 *
 * Auth: Bearer STRIKEPULSE_CRON_SECRET when configured.
 */
import { NextResponse } from "next/server";
import { fetchSpotPrice } from "@/lib/pyth";
import { isStrikePulseMarket, marketName, ROLLING_ASSETS, ROLLING_DURATIONS, ROLLING_SEED_USDC, decodeName, roundStrike, type RollingAsset } from "@/lib/markets";
import { getBuilderClient, requireCronSecret } from "@/lib/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!requireCronSecret(req)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  try {
    const { client, keypair } = getBuilderClient();
    const now = Math.floor(Date.now() / 1000);
    const all = await client.fetchAllMarkets(443);
    const builder = keypair.publicKey.toBase58();
    const live = all.filter(
      ({ account }) =>
        isStrikePulseMarket(account, builder) &&
        !account.resolved &&
        account.endTs.toNumber() > now,
    );

    const created: unknown[] = [];
    const skipped: string[] = [];
    for (const asset of ROLLING_ASSETS) {
      const spot = await fetchSpotPrice(asset);
      const strike = roundStrike(asset, spot);
      for (const duration of ROLLING_DURATIONS) {
        // Burn control (8 Dec 2026): 1h rolls SOL only (see worker/resolver.cjs).
        if (duration === 3600 && asset !== "SOL") continue;
        // One live market per (asset, duration): match on asset + on-chain
        // duration (endTs - startTs), not on the name — the strike is
        // re-rounded from spot each run. Tolerance +/-300s, not exact
        // `=== duration`: PDA 24h markets land 1-27s short of 86400, so
        // the exact check never matched them and duplicates were created
        // every run (see worker/resolver.cjs).
        const exists = live.some(({ account }) => {
          const parsed = decodeName(account.name).match(/^([A-Z]{3,4}) > /);
          return (
            parsed?.[1] === asset &&
            Math.abs(account.endTs.toNumber() - account.startTs.toNumber() - duration) <= 300
          );
        });
        if (exists) {
          skipped.push(`${asset} ${duration}s`);
          continue;
        }
        const end = now + duration;
        const name = marketName(asset, strike, end);
        const { marketId, marketPda, signature } = await client.send.createMarket({
          name,
          durationSecs: duration,
          initialPriceBps: 5000,
          depositUsdc: ROLLING_SEED_USDC,
        });
        created.push({ asset, duration, strike, spot, name, marketId, marketPda, signature });
      }
    }
    return NextResponse.json({ ok: true, created, skipped });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
