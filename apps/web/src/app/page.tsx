import { headers } from "next/headers";
import Link from "next/link";
import { CLUSTER, MARKET_ASSETS, MARKET_DURATIONS } from "@/lib/config";
import type { ListedMarket } from "@/lib/markets";
import { splitMarkets } from "@/lib/markets";
import MarketsList from "@/components/MarketsList";
import BurnerBar from "@/components/BurnerBar";
import LiquidationsFeed from "@/components/LiquidationsFeed";

/**
 * Homepage — server-rendered stats + latest resolved proofs.
 *
 * The stats and the proof links below are fetched server-side (same
 * /api/markets the client polls) and rendered into the initial HTML, so a
 * reader — or a judge — sees the market list without running JavaScript.
 * After hydration MarketsList keeps polling /api/markets every 15 s from the
 * server-rendered snapshot. If the server-side fetch fails, the page still
 * renders and the client list loads in the browser; the failure is shown
 * honestly instead of fake numbers.
 */
export const dynamic = "force-dynamic";

async function loadMarketsServerSide(): Promise<{ markets: ListedMarket[]; error: string | null }> {
  try {
    const host = headers().get("host");
    const site = process.env.NEXT_PUBLIC_SITE_URL;
    const base =
      site ??
      (host
        ? `${host.includes("localhost") || host.includes("127.0.0.1") ? "http" : "https"}://${host}`
        : "https://strikepulse.vercel.app");
    const res = await fetch(`${base}/api/markets`, {
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return { markets: [], error: `markets API returned HTTP ${res.status}` };
    const body = (await res.json()) as { ok: boolean; markets?: ListedMarket[]; error?: string };
    if (!body.ok || !Array.isArray(body.markets)) {
      return { markets: [], error: body.error ?? "markets API error" };
    }
    return { markets: body.markets, error: null };
  } catch (e) {
    return { markets: [], error: e instanceof Error ? e.message : String(e) };
  }
}

export default async function Home() {
  const { markets, error } = await loadMarketsServerSide();
  const { live, legacy, resolved } = splitMarkets(markets);
  const yes = resolved.filter((m) => m.winner === "yes").length;
  const no = resolved.filter((m) => m.winner === "no").length;
  // Expired but still ours (builder or PDA authority) — the keeper may
  // resolve them on its next run; they are NOT legacy.
  const expiredUnresolved = markets.filter(
    (m) => !m.resolved && m.expired && !legacy.includes(m),
  );
  const latestResolved = [...resolved].sort((a, b) => b.endTs - a.endTs).slice(0, 5);

  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100">
      <div className="mx-auto max-w-5xl px-6 py-10">
        <p className="text-sm font-semibold uppercase tracking-widest text-emerald-400">
          StrikePulse — Solana Perps &amp; Prediction Markets
        </p>
        <h1 className="mt-4 text-4xl font-bold leading-tight sm:text-5xl">
          Price-strike markets with zero liquidation.
        </h1>
        <p className="mt-4 max-w-2xl text-lg text-zinc-400">
          Trade a crypto price-strike outcome. Max loss is your stake — no
          liquidation price, no funding rate. Every market resolves
          automatically and verifiably against Pyth oracle data.
        </p>

        <div className="mt-8 flex flex-wrap gap-3">
          <span className="rounded-full border border-zinc-700 px-4 py-2 text-sm">
            Cluster: {CLUSTER}
          </span>
          <span className="rounded-full border border-zinc-700 px-4 py-2 text-sm">
            Assets: {MARKET_ASSETS.join(" · ")}
          </span>
          <span className="rounded-full border border-zinc-700 px-4 py-2 text-sm">
            Durations: {MARKET_DURATIONS.map((d) => `${d / 60}m`).join(" · ")}
          </span>
          <a href="/create" className="rounded-full bg-emerald-600 px-4 py-2 text-sm font-semibold text-white">
            + Create a strike
          </a>
          <a href="/vaults" className="rounded-full border border-zinc-700 px-4 py-2 text-sm">
            Commitment vaults
          </a>
        </div>

        <section aria-label="Market statistics" className="mt-8 rounded-2xl border border-zinc-800 bg-zinc-900 p-6">
          {error ? (
            <p className="text-sm text-amber-300">
              Live statistics could not be loaded on the server ({error}) — the market list below
              loads in your browser.
            </p>
          ) : (
            <>
              <p className="text-lg">
                <span className="font-bold">{markets.length} total markets</span>
                {" · "}
                <span className="font-bold">{resolved.length} resolved</span>
                {" "}({yes} YES / {no} NO)
                {" · "}
                <span className="font-bold">{live.length} live</span>
                {expiredUnresolved.length > 0 && (
                  <>
                    {" · "}
                    <span>{expiredUnresolved.length} expired, awaiting resolution</span>
                  </>
                )}
                {legacy.length > 0 && (
                  <>
                    {" · "}
                    <span className="text-zinc-400">{legacy.length} legacy (unresolvable)</span>
                  </>
                )}
              </p>
              {latestResolved.length > 0 && (
                <div className="mt-4">
                  <h2 className="text-sm font-semibold text-zinc-400">Latest resolved proofs</h2>
                  <ul className="mt-2 space-y-1 text-sm">
                    {latestResolved.map((m) => (
                      <li key={m.marketPda}>
                        <Link href={`/proof/${m.marketId}`} className="underline">
                          {m.asset} &gt; {m.strike.toFixed(2)}
                        </Link>{" "}
                        — {m.winner?.toUpperCase()} won · proof /proof/{m.marketId}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </section>

        <BurnerBar />

        <section className="mt-10">
          <h2 className="text-xl font-semibold">Live markets</h2>
          <p className="mt-1 text-sm text-zinc-500">
            Rolling SOL / BTC / ETH strikes (15m · 1h · 24h), created and resolved
            automatically. Prices refresh every 15 s.
          </p>
          <MarketsList initialMarkets={error ? undefined : markets} />
        </section>

        <section className="mt-10">
          <h2 className="text-xl font-semibold">Perps liquidations — live feed</h2>
          <p className="mt-1 text-sm text-zinc-500">
            Real CEX perps liquidations for SOL / BTC / ETH (mainnet read-only
            reference — the demo itself runs on devnet). Source: OKX, with
            Binance as fallback; cached persistently so the feed survives a
            source outage.
          </p>
          <div className="mt-4">
            <LiquidationsFeed />
          </div>
        </section>

        <section className="mt-10">
          <h2 className="text-xl font-semibold">Perps hedge simulator — live data, simulated trades</h2>
          <p className="mt-1 text-sm text-zinc-500">
            Live OKX perps data for SOL / BTC / ETH (mark price, funding rate,
            open interest — mainnet read-only reference). The hedge simulator
            in <code>lib/perps.ts</code> prices a long/short hedge against a
            YES/NO prediction leg from those live prices and is labelled a
            simulation: it places no real perp trade and opens no position.
            Live snapshot:{" "}
            <a href="/api/perps" className="underline">/api/perps</a>
          </p>
        </section>

        <section className="mt-12 rounded-2xl border border-zinc-800 bg-zinc-900 p-6">
          <h2 className="text-xl font-semibold">How it works</h2>
          <ol className="mt-4 list-decimal space-y-2 pl-5 text-zinc-300">
            <li>Pick an asset and a strike — a rolling market is created on-chain via the PREDICT pm-AMM program.</li>
            <li>Trade YES/NO with mUSDC. Your worst case is the stake you put in.</li>
            <li>At expiry, the Pyth Hermes auto-resolver fetches the official price proof and resolves the market on-chain.</li>
            <li>Winners claim with one click. The audit proof is public in the UI.</li>
            <li>Trade from any wallet via a Blink: the Solana Action at <code>/api/actions/trade</code> builds a real devnet pm-AMM swap for your wallet (Phantom / Solflare) to sign.</li>
          </ol>
          <p className="mt-6 text-sm text-zinc-500">
            Devnet only. Program ID GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y (identical on
            devnet &amp; mainnet — the app defaults to devnet). No wash trading, no mock
            transactions: every trade is a real on-chain transaction.
          </p>
        </section>
      </div>
    </main>
  );
}
