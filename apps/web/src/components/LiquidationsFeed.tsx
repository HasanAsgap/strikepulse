"use client";

/**
 * Liquidations feed — real perps liquidation events (mainnet read-only
 * reference; the StrikePulse demo itself runs on devnet). Polls
 * /api/liquidations every 30 s. Shows the live source, a "stale" badge
 * when the list comes from cache, and an honest empty state instead of
 * fabricated events when both sources are down and no cache exists.
 */
import { useEffect, useState } from "react";
import type { LiquidationEvent, LiquidationsResult } from "@/lib/liquidations";

function fmtUsd(n: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(n);
}

function fmtTime(ms: number): string {
  return new Date(ms).toLocaleTimeString("en-GB", { hour12: false });
}

export default function LiquidationsFeed() {
  const [data, setData] = useState<LiquidationsResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch("/api/liquidations");
        const body = (await res.json()) as LiquidationsResult;
        if (!alive) return;
        setData(body);
        setError(null);
      } catch (e) {
        if (!alive) return;
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (alive) setLoading(false);
      }
    };
    void load();
    const id = setInterval(() => void load(), 30_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  const items: LiquidationEvent[] = data?.liquidations ?? [];

  return (
    <section className="rounded-lg border border-neutral-800 bg-neutral-900 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold text-neutral-100">Liquidations</h2>
        {data?.stale && (
          <span className="rounded bg-amber-500/20 px-2 py-0.5 text-xs font-medium text-amber-300">
            stale — cached {data.cachedAt ? new Date(data.cachedAt).toLocaleTimeString("en-GB") : ""}
          </span>
        )}
        {data && !data.stale && data.liquidations.length > 0 && (
          <span className="rounded bg-emerald-500/20 px-2 py-0.5 text-xs font-medium text-emerald-300">
            live
          </span>
        )}
        <span className="ml-auto text-xs text-neutral-400">
          source: {data?.source ?? "…"} · cache: {data?.cache ?? "…"}
        </span>
      </div>
      <p className="mt-1 text-xs text-neutral-400">
        Mainnet read-only reference — StrikePulse demo runs on devnet. Real CEX perps liquidations
        for SOL / BTC / ETH, not StrikePulse trades.
      </p>

      {loading && <p className="mt-3 text-sm text-neutral-400">Loading liquidations…</p>}
      {error && !loading && (
        <p className="mt-3 text-sm text-red-400">Could not load liquidations: {error}</p>
      )}
      {!loading && !error && items.length === 0 && (
        <p className="mt-3 text-sm text-neutral-400">
          No liquidation events right now — both live sources are down and no cached feed exists
          yet. Nothing is fabricated; the feed fills in automatically once a source answers.
        </p>
      )}

      {items.length > 0 && (
        <ul className="mt-3 divide-y divide-neutral-800">
          {items.slice(0, 20).map((e, i) => (
            <li key={`${e.venue}-${e.asset}-${e.time}-${i}`} className="flex items-center gap-3 py-2 text-sm">
              <span
                className={
                  e.side === "long"
                    ? "w-14 shrink-0 rounded bg-red-500/20 px-1.5 py-0.5 text-center text-xs font-semibold text-red-300"
                    : "w-14 shrink-0 rounded bg-emerald-500/20 px-1.5 py-0.5 text-center text-xs font-semibold text-emerald-300"
                }
              >
                {e.side === "long" ? "LONG liq" : "SHORT liq"}
              </span>
              <span className="w-12 shrink-0 font-semibold text-neutral-100">{e.asset}</span>
              <span className="shrink-0 font-medium text-neutral-200">{fmtUsd(e.amountUsd)}</span>
              <span className="shrink-0 text-neutral-400">@ ${e.price.toLocaleString("en-US")}</span>
              <span className="ml-auto shrink-0 text-xs text-neutral-500">
                {e.venue} · {fmtTime(e.time)}
              </span>
            </li>
          ))}
        </ul>
      )}

      {data && data.counts.total > 0 && (
        <p className="mt-2 text-xs text-neutral-500">
          {data.counts.total} events · OKX {data.sources.okx.ok ? "ok" : "down"}
          {" · "}Binance {data.sources.binance.ok ? "ok" : "down"}
        </p>
      )}
    </section>
  );
}
