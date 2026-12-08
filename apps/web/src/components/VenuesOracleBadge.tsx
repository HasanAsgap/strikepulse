"use client";

/**
 * Venues + oracle badge — the second-venue and oracle legs, visible in the
 * UI (ronde 11 P0 #5). Polls /api/venues and /api/oracle every 30 s.
 *
 * Shows, per asset: the Pyth on-chain price the demo itself reads (devnet)
 * with its age, the second-venue mainnet reference price (Jupiter, or
 * CoinGecko where Jupiter has no mint — labelled as such), and the spread
 * between them. Oracle staleness is shown, not hidden. Nothing here claims
 * the demo is mainnet.
 */
import { useEffect, useState } from "react";

interface VenuePrice {
  venue: string;
  asset: string;
  price: number | null;
  time: string;
  source: string;
  network: string;
  stale: boolean;
  error?: string;
}

interface VenuesBody {
  ok: boolean;
  assets: Record<
    string,
    { jupiter: VenuePrice | null; pyth: VenuePrice | null; spreadPct: number | null }
  >;
}

interface OracleAsset {
  price?: number;
  publishTime?: number;
  ageSeconds?: number;
  stale: boolean;
  error?: string;
}

interface OracleBody {
  ok: boolean;
  assets: Record<string, OracleAsset>;
}

function fmtUsd(n: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n);
}

function fmtAge(seconds: number): string {
  if (seconds < 60) return `${Math.floor(seconds)}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  return `${(seconds / 3600).toFixed(1)}h ago`;
}

const ASSETS = ["SOL", "BTC", "ETH"];

export default function VenuesOracleBadge() {
  const [venues, setVenues] = useState<VenuesBody | null>(null);
  const [oracle, setOracle] = useState<OracleBody | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const [vRes, oRes] = await Promise.all([fetch("/api/venues"), fetch("/api/oracle")]);
        const vBody = (await vRes.json()) as VenuesBody;
        const oBody = (await oRes.json()) as OracleBody;
        if (!alive) return;
        setVenues(vBody);
        setOracle(oBody);
        setError(null);
      } catch (e) {
        if (!alive) return;
        setError(e instanceof Error ? e.message : String(e));
      }
    };
    void load();
    const id = setInterval(() => void load(), 30_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  if (error && !venues && !oracle) {
    return (
      <p className="text-sm text-amber-300">
        Venues / oracle data could not be loaded ({error}) — no numbers are shown rather than fabricated ones.
      </p>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="text-zinc-500">
            <th className="py-1 pr-4 font-medium">Asset</th>
            <th className="py-1 pr-4 font-medium">Pyth on-chain (devnet)</th>
            <th className="py-1 pr-4 font-medium">Oracle age</th>
            <th className="py-1 pr-4 font-medium">2nd venue (mainnet ref)</th>
            <th className="py-1 font-medium">Spread</th>
          </tr>
        </thead>
        <tbody>
          {ASSETS.map((asset) => {
            const v = venues?.assets[asset];
            const o = oracle?.assets[asset];
            const pythPrice = v?.pyth?.price ?? o?.price ?? null;
            const age = o?.ageSeconds;
            const second = v?.jupiter;
            const spread = v?.spreadPct ?? null;
            return (
              <tr key={asset} className="border-t border-zinc-800">
                <td className="py-2 pr-4 font-semibold">{asset}</td>
                <td className="py-2 pr-4">
                  {pythPrice !== null ? fmtUsd(pythPrice) : <span className="text-zinc-500">—</span>}
                  {v?.pyth?.stale && (
                    <span className="ml-2 rounded-full bg-amber-900 px-2 py-0.5 text-xs text-amber-300">stale</span>
                  )}
                </td>
                <td className="py-2 pr-4">
                  {age !== undefined ? (
                    <>
                      {fmtAge(age)}
                      {o?.stale && (
                        <span className="ml-2 rounded-full bg-amber-900 px-2 py-0.5 text-xs text-amber-300">
                          stale &gt; 15m
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="text-zinc-500">—</span>
                  )}
                </td>
                <td className="py-2 pr-4">
                  {second && second.price !== null ? (
                    <>
                      {fmtUsd(second.price)}{" "}
                      <span className="text-xs text-zinc-500">
                        · {second.venue} ({second.network})
                      </span>
                    </>
                  ) : (
                    <span className="text-zinc-500">—</span>
                  )}
                </td>
                <td className="py-2">
                  {spread !== null ? `${spread >= 0 ? "+" : ""}${spread.toFixed(3)}%` : <span className="text-zinc-500">—</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-zinc-500">
        Jupiter / CoinGecko prices are mainnet reference only; the StrikePulse demo, its markets and its Pyth oracle
        reads stay on devnet. Spread = (2nd venue − Pyth) / Pyth.
      </p>
    </div>
  );
}
