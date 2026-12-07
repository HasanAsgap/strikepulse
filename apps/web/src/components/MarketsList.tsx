"use client";

/**
 * Live market list — polls /api/markets every 15 s (public devnet RPC
 * rate-limits harder than that). Groups by duration, newest first.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import type { ListedMarket } from "@/lib/markets";
import { durationLabel, splitMarkets } from "@/lib/markets";

function fmtPct(p: number): string {
  return `${(p * 100).toFixed(1)}%`;
}

function countdown(secs: number): string {
  if (secs <= 0) return "expired";
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) return `${h}h ${m}m left`;
  if (m > 0) return `${m}m ${s}s left`;
  return `${s}s left`;
}

export default function MarketsList({ initialMarkets }: { initialMarkets?: ListedMarket[] }) {
  const [markets, setMarkets] = useState<ListedMarket[]>(initialMarkets ?? []);
  const [error, setError] = useState<string | null>(null);
  // When the server rendered a snapshot (SSR homepage), show it immediately
  // and refresh it on the 15 s poll; otherwise show the loading state.
  const [loading, setLoading] = useState(!initialMarkets);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch("/api/markets");
        const body = (await res.json()) as { ok: boolean; markets?: ListedMarket[]; error?: string };
        if (!alive) return;
        if (body.ok && body.markets) {
          setMarkets(body.markets);
          setError(null);
        } else {
          setError(body.error ?? "failed to load markets");
        }
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (alive) setLoading(false);
      }
    };
    void load();
    const t = setInterval(load, 15000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  if (loading) return <p className="mt-4 text-sm text-zinc-500">Loading live markets…</p>;
  if (error) return <p className="mt-4 text-sm text-rose-400">Could not load markets: {error}</p>;
  if (markets.length === 0) {
    return (
      <p className="mt-4 text-sm text-zinc-500">
        No live markets yet — the rolling scheduler creates SOL/BTC/ETH strikes every few
        minutes. Check back shortly, or create one yourself.
      </p>
    );
  }

  const { live, awaiting, legacy, resolved } = splitMarkets(markets);

  return (
    <div className="mt-4 space-y-3">
      {live.map((m) => (
        <Link key={m.marketPda} href={`/market/${m.marketId}`} className="block">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-800 bg-zinc-900 px-5 py-4 hover:border-emerald-600">
            <div>
              <p className="font-semibold">
                {m.asset} &gt; {m.strike.toFixed(2)}{" "}
                <span className="text-zinc-500">· {durationLabel(m.endTs - m.startTs)}</span>
              </p>
              <p className="text-sm text-zinc-400">
                Expires {new Date(m.endTs * 1000).toLocaleString()} · {countdown(m.secondsLeft)}
              </p>
            </div>
            <div className="text-right">
              <p className="text-xl font-bold text-emerald-400">{fmtPct(m.price)} YES</p>
              <p className="text-xs text-zinc-500">#{m.marketId}</p>
            </div>
          </div>
        </Link>
      ))}
      {/* AWAITING — expired under our authority, keeper resolves on its next run.
          Shown separately from Live: these markets are no longer trading. */}
      {awaiting.length > 0 && (
        <details className="rounded-2xl border border-zinc-800 bg-zinc-900 px-5 py-4">
          <summary className="cursor-pointer text-sm font-semibold">
            Expired — awaiting resolution ({awaiting.length})
          </summary>
          <p className="mt-2 text-xs text-zinc-500">
            These markets expired under our authority (builder or PDA) and the
            keeper resolves them on its next run (scheduled every 5 min,
            GitHub scheduling lands runs ~hourly). They are not live and are
            not counted as live.
          </p>
          <ul className="mt-3 space-y-2 text-sm text-zinc-400">
            {awaiting.map((m) => (
              <li key={m.marketPda}>
                <Link href={`/market/${m.marketId}`} className="underline">
                  {m.asset} &gt; {m.strike.toFixed(2)}
                </Link>{" "}
                — expired {new Date(m.endTs * 1000).toLocaleString()} · awaiting keeper
              </li>
            ))}
          </ul>
        </details>
      )}
      {/* LEGACY — permanently unresolvable, disclosed, not hidden */}
      {legacy.length > 0 && (
        <details className="rounded-2xl border border-zinc-800 bg-zinc-900 px-5 py-4">
          <summary className="cursor-pointer text-sm font-semibold">
            Legacy / Unresolvable — disclosed ({legacy.length})
          </summary>
          <p className="mt-2 text-xs text-zinc-500">
            These markets expired unresolved and were created under a previous
            builder keypair. resolve_market is authority-only, so only that
            keypair could resolve them — and their Hermes price window has
            expired. They are shown here for honesty, not hidden.
          </p>
          <ul className="mt-3 space-y-2 text-sm text-zinc-400">
            {legacy.map((m) => (
              <li key={m.marketPda}>
                <Link href={`/market/${m.marketId}`} className="underline">
                  {m.asset} &gt; {m.strike.toFixed(2)}
                </Link>{" "}
                — expired {new Date(m.endTs * 1000).toLocaleString()} · cannot resolve
              </li>
            ))}
          </ul>
        </details>
      )}

      {resolved.length > 0 && (
        <details className="rounded-2xl border border-zinc-800 bg-zinc-900 px-5 py-4">
          <summary className="cursor-pointer text-sm font-semibold">
            Recently resolved ({resolved.length})
          </summary>
          <ul className="mt-3 space-y-2 text-sm text-zinc-400">
            {resolved.slice(0, 10).map((m) => (
              <li key={m.marketPda}>
                <Link href={`/market/${m.marketId}`} className="underline">
                  {m.asset} &gt; {m.strike.toFixed(2)}
                </Link>{" "}
                — {m.winner?.toUpperCase()} won ·{" "}
                <Link
                  href={`/proof/${m.marketId}`}
                  className="ml-2 inline-block rounded-full border border-emerald-600 px-3 py-1 text-xs font-semibold text-emerald-400 hover:bg-emerald-600 hover:text-white"
                >
                  Proof →
                </Link>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
