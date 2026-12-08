"use client";

/**
 * Perps widget — the perps leg, visible in the UI (ronde 11 P0 #5).
 *
 * Two honest parts, labelled everywhere:
 *  1. LIVE PERPS MARKET DATA — real OKX perpetual-swap data (mark price,
 *     funding rate, open interest) for SOL / BTC / ETH, polled from
 *     /api/perps every 30 s. Mainnet read-only reference; the demo itself
 *     runs on devnet.
 *  2. HEDGE SIMULATOR — interactive simulateHedge: pick an asset, a
 *     prediction side, stake, entry price and strike, plus a hedge size,
 *     entry price and leverage, and the pure math in lib/perps.ts prices
 *     the combined outcome at the LIVE mark price. It is labelled
 *     SIMULATION everywhere: it places no real perp trade, opens no
 *     position, and moves no funds.
 */
import { useEffect, useState } from "react";
import {
  PERPS_ASSETS,
  simulateHedge,
  suggestHedgeDirection,
  type HedgeSimulation,
  type PerpsAsset,
  type PerpsSnapshot,
} from "@/lib/perps";

function fmtUsd(n: number, digits = 2): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(n);
}

function fmtCompactUsd(n: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(n);
}

function fmtPct(n: number, digits = 4): string {
  return `${n.toFixed(digits)}%`;
}

function fmtTime(ms: number): string {
  return new Date(ms).toLocaleTimeString("en-GB", { hour12: false });
}

export default function PerpsWidget() {
  const [snap, setSnap] = useState<PerpsSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [asset, setAsset] = useState<PerpsAsset>("SOL");
  const [side, setSide] = useState<"yes" | "no">("yes");
  const [stakeUsd, setStakeUsd] = useState("10");
  const [entryPrice, setEntryPrice] = useState("0.5");
  const [strike, setStrike] = useState("");
  const [hedgeSizeUsd, setHedgeSizeUsd] = useState("100");
  const [hedgeEntryPrice, setHedgeEntryPrice] = useState("");
  const [leverage, setLeverage] = useState("1");
  const [fundingPeriods, setFundingPeriods] = useState("3");
  const [result, setResult] = useState<HedgeSimulation | null>(null);
  const [simError, setSimError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch("/api/perps");
        const body = (await res.json()) as PerpsSnapshot;
        if (!alive) return;
        setSnap(body);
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

  const live = snap?.assets.find((a) => a.asset === asset) ?? null;
  const mark = live?.markPrice ?? null;

  function runSimulation() {
    setSimError(null);
    setResult(null);
    if (mark === null || !live) {
      setSimError("No live mark price yet — wait for the OKX feed to load.");
      return;
    }
    const stake = Number(stakeUsd);
    const predEntry = Number(entryPrice);
    const strikePx = strike.trim() === "" ? mark : Number(strike);
    const hedgeSize = Number(hedgeSizeUsd);
    const hedgeEntry = hedgeEntryPrice.trim() === "" ? mark : Number(hedgeEntryPrice);
    const lev = Number(leverage);
    const periods = Number(fundingPeriods);
    try {
      const sim = simulateHedge(
        asset,
        { side, stakeUsd: stake, entryPrice: predEntry, strike: strikePx },
        {
          direction: suggestHedgeDirection(side),
          sizeUsd: hedgeSize,
          entryPrice: hedgeEntry,
          leverage: lev,
          fundingRatePerPeriod: live.fundingRate,
          fundingPeriods: periods,
        },
        mark,
      );
      setResult(sim);
    } catch (e) {
      setSimError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div className="space-y-6">
      {/* ---- live perps market data ---- */}
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-6">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-lg font-semibold">Perps — live OKX reference</h3>
          {snap && (
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                snap.source === "okx"
                  ? "bg-emerald-900 text-emerald-300"
                  : snap.source === "cache"
                    ? "bg-amber-900 text-amber-300"
                    : "bg-red-900 text-red-300"
              }`}
            >
              {snap.source === "okx" ? "LIVE · OKX" : snap.source === "cache" ? "STALE · cached" : "UNAVAILABLE"}
            </span>
          )}
          <span className="text-xs text-zinc-500">mainnet read-only — demo runs on devnet</span>
        </div>

        {loading && <p className="mt-4 text-sm text-zinc-400">Loading live perps data…</p>}
        {error && !snap && (
          <p className="mt-4 text-sm text-amber-300">
            Perps feed could not be loaded ({error}) — no numbers are shown rather than fabricated ones.
          </p>
        )}
        {snap && snap.assets.length > 0 && (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="text-zinc-500">
                  <th className="py-1 pr-4 font-medium">Asset</th>
                  <th className="py-1 pr-4 font-medium">Mark price</th>
                  <th className="py-1 pr-4 font-medium">Funding / 8h</th>
                  <th className="py-1 pr-4 font-medium">Funding / yr</th>
                  <th className="py-1 pr-4 font-medium">Open interest</th>
                  <th className="py-1 font-medium">Next funding</th>
                </tr>
              </thead>
              <tbody>
                {snap.assets.map((a) => (
                  <tr key={a.asset} className="border-t border-zinc-800">
                    <td className="py-2 pr-4 font-semibold">{a.asset}</td>
                    <td className="py-2 pr-4">{fmtUsd(a.markPrice)}</td>
                    <td className="py-2 pr-4">{fmtPct(a.fundingRate * 100)}</td>
                    <td className="py-2 pr-4">{fmtPct(a.fundingRateAnnualizedPct, 2)}</td>
                    <td className="py-2 pr-4">{fmtCompactUsd(a.openInterestUsd)}</td>
                    <td className="py-2">{fmtTime(a.nextFundingTime)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-zinc-500">
              Fetched {snap.assets[0]?.fetchedAt ? fmtTime(new Date(snap.assets[0].fetchedAt).getTime()) : "—"} ·{" "}
              {snap.note}
            </p>
          </div>
        )}
        {snap && snap.assets.length === 0 && (
          <p className="mt-4 text-sm text-amber-300">
            Live OKX fetch failed and no cached payload exists yet — no numbers are shown rather than fabricated ones.
          </p>
        )}
      </div>

      {/* ---- interactive hedge simulator ---- */}
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-6">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-lg font-semibold">Hedge simulator</h3>
          <span className="rounded-full bg-amber-900 px-2 py-0.5 text-xs font-semibold text-amber-300">
            SIMULATION — not a real perp trade
          </span>
        </div>
        <p className="mt-2 text-sm text-zinc-400">
          Price a prediction leg hedged by a perp leg, resolved at the live {asset} mark price
          {mark !== null ? ` (${fmtUsd(mark)})` : ""}. A YES holder hedges SHORT, a NO holder hedges LONG. No
          position is opened and no funds move.
        </p>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block text-sm">
            <span className="text-zinc-400">Asset</span>
            <select
              value={asset}
              onChange={(e) => setAsset(e.target.value as PerpsAsset)}
              className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100"
            >
              {PERPS_ASSETS.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            <span className="text-zinc-400">Prediction side</span>
            <select
              value={side}
              onChange={(e) => setSide(e.target.value as "yes" | "no")}
              className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100"
            >
              <option value="yes">YES — price ≥ strike</option>
              <option value="no">NO — price &lt; strike</option>
            </select>
          </label>
          <label className="block text-sm">
            <span className="text-zinc-400">Stake (USD)</span>
            <input
              type="number"
              min="0"
              step="any"
              value={stakeUsd}
              onChange={(e) => setStakeUsd(e.target.value)}
              className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100"
            />
          </label>
          <label className="block text-sm">
            <span className="text-zinc-400">Prediction entry price (0–1)</span>
            <input
              type="number"
              min="0"
              max="1"
              step="any"
              value={entryPrice}
              onChange={(e) => setEntryPrice(e.target.value)}
              className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100"
            />
          </label>
          <label className="block text-sm">
            <span className="text-zinc-400">Strike (USD, blank = live mark)</span>
            <input
              type="number"
              min="0"
              step="any"
              value={strike}
              placeholder={mark !== null ? fmtUsd(mark) : ""}
              onChange={(e) => setStrike(e.target.value)}
              className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100"
            />
          </label>
          <label className="block text-sm">
            <span className="text-zinc-400">Hedge size (USD notional)</span>
            <input
              type="number"
              min="0"
              step="any"
              value={hedgeSizeUsd}
              onChange={(e) => setHedgeSizeUsd(e.target.value)}
              className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100"
            />
          </label>
          <label className="block text-sm">
            <span className="text-zinc-400">Hedge entry price (blank = live mark)</span>
            <input
              type="number"
              min="0"
              step="any"
              value={hedgeEntryPrice}
              placeholder={mark !== null ? fmtUsd(mark) : ""}
              onChange={(e) => setHedgeEntryPrice(e.target.value)}
              className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100"
            />
          </label>
          <label className="block text-sm">
            <span className="text-zinc-400">Leverage (≥ 1)</span>
            <input
              type="number"
              min="1"
              step="any"
              value={leverage}
              onChange={(e) => setLeverage(e.target.value)}
              className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100"
            />
          </label>
          <label className="block text-sm">
            <span className="text-zinc-400">Funding periods held (8h each)</span>
            <input
              type="number"
              min="0"
              step="1"
              value={fundingPeriods}
              onChange={(e) => setFundingPeriods(e.target.value)}
              className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100"
            />
          </label>
        </div>

        <p className="mt-3 text-sm text-zinc-400">
          Hedge direction: <strong className="text-zinc-200">{suggestHedgeDirection(side).toUpperCase()}</strong>{" "}
          (auto — offsets a {side.toUpperCase()} prediction leg)
          {live !== null && <> · funding rate applied: {fmtPct(live.fundingRate * 100)} / 8h</>}
        </p>

        <button
          type="button"
          onClick={runSimulation}
          disabled={mark === null}
          className="mt-4 rounded-full bg-emerald-600 px-5 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          Simulate hedge
        </button>
        {mark === null && (
          <p className="mt-2 text-xs text-zinc-500">Waiting for the live mark price before simulating…</p>
        )}

        {simError && <p className="mt-4 text-sm text-red-300">Simulation error: {simError}</p>}

        {result && (
          <div className="mt-4 rounded-xl border border-zinc-700 bg-zinc-950 p-4 text-sm">
            <p className="font-semibold">
              SIMULATION result — {result.asset} @ {fmtUsd(result.markPrice)} (live mark) ·{" "}
              {result.prediction.resolvesYes ? "resolves YES" : "resolves NO"} · prediction{" "}
              {result.prediction.won ? "WON" : "LOST"}
            </p>
            <dl className="mt-3 grid gap-x-6 gap-y-1 sm:grid-cols-2">
              <div className="flex justify-between"><dt className="text-zinc-400">Prediction payout</dt><dd>{fmtUsd(result.prediction.payoutUsd)}</dd></div>
              <div className="flex justify-between"><dt className="text-zinc-400">Prediction PnL</dt><dd>{fmtUsd(result.prediction.pnlUsd)}</dd></div>
              <div className="flex justify-between"><dt className="text-zinc-400">Hedge PnL (before funding)</dt><dd>{fmtUsd(result.pnlUsd)}</dd></div>
              <div className="flex justify-between"><dt className="text-zinc-400">Funding cost (hedger pays +)</dt><dd>{fmtUsd(result.fundingCostUsd)}</dd></div>
              <div className="flex justify-between"><dt className="text-zinc-400">Hedge net PnL</dt><dd>{fmtUsd(result.netPnlUsd)}</dd></div>
              <div className="flex justify-between"><dt className="text-zinc-400">Hedge ROI on margin</dt><dd>{result.roiPct.toFixed(2)}%</dd></div>
              <div className="flex justify-between"><dt className="text-zinc-400">Liquidation price</dt><dd>{result.liquidationPrice === null ? "none at 1x" : fmtUsd(result.liquidationPrice)}</dd></div>
              <div className="flex justify-between"><dt className="text-zinc-400">Hedge offsets prediction loss</dt><dd>{result.hedgeOffsetsPct === null ? "— (prediction did not lose)" : `${result.hedgeOffsetsPct.toFixed(1)}%`}</dd></div>
              <div className="flex justify-between font-semibold"><dt>Combined PnL</dt><dd>{fmtUsd(result.combinedPnlUsd)}</dd></div>
            </dl>
            <p className="mt-3 text-xs text-zinc-500">{result.note}</p>
          </div>
        )}
      </div>
    </div>
  );
}
