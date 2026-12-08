"use client";

/**
 * Perps-vs-pm-AMM payoff & dynamic-liquidity visualizer.
 *
 * Two honest pictures, both computed live from the market:
 *  1. Payoff at expiry: a perp (linear P&L, liquidated past a point) vs a
 *     pm-AMM YES token (bounded: max loss = stake, max win = 1 mUSDC/token).
 *  2. Dynamic liquidity: L_eff = L0·√(T−t) decays to zero at expiry — the
 *     reason pm-AMM prices move faster near expiry (uniform LVR).
 *
 * Pure SVG, no chart dependency.
 */

import { useMemo } from "react";
import { expectedDailyLvr, i80f48ToNumber, poolValue } from "@pm-amm/sdk/math";
import type { MarketAccount } from "@pm-amm/sdk";
import { marketState } from "@/lib/pm-amm-helpers";

function line(points: [number, number][]): string {
  return points.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
}

export default function PayoffVisualizer({
  market,
  stake,
}: {
  market: MarketAccount;
  stake: number;
}) {
  const st = marketState(market);
  const W = 520;
  const H = 200;
  const PAD = 28;

  const payoff = useMemo(() => {
    // x: underlying price move -50%..+50% relative to strike; y: P&L per 1 mUSDC stake.
    const pts: [number, number][] = [];
    const perpPts: [number, number][] = [];
    for (let i = 0; i <= 40; i++) {
      const move = -0.5 + (i / 40) * 1.0; // -50% .. +50%
      const x = PAD + ((move + 0.5) / 1) * (W - 2 * PAD);
      // pm-AMM YES token bought at current price: win 1/stakePrice if price>strike.
      const win = move > 0 ? 1 / Math.max(st.price, 0.01) - 1 : -1;
      const y = H - PAD - ((Math.max(-1, Math.min(2, win)) + 1) / 3) * (H - 2 * PAD);
      pts.push([x, y]);
      // 5x perp: P&L = 5*move, liquidated at -20%.
      const perp = move <= -0.2 ? -1 : 5 * move;
      const py = H - PAD - ((Math.max(-1, Math.min(2, perp)) + 1) / 3) * (H - 2 * PAD);
      perpPts.push([x, py]);
    }
    return { pts, perpPts };
  }, [st.price]);

  const lCurve = useMemo(() => {
    const total = Math.max(market.endTs.toNumber() - market.startTs.toNumber(), 1);
    const lZero = i80f48ToNumber(market.lZero);
    const pts: [number, number][] = [];
    for (let i = 0; i <= 40; i++) {
      const t = (i / 40) * total;
      const lEff = lZero * Math.sqrt(Math.max(total - t, 0));
      const x = PAD + (t / total) * (W - 2 * PAD);
      const y = H - PAD - (lEff / lZero) * (H - 2 * PAD);
      pts.push([x, y]);
    }
    return pts;
  }, [market]);

  // LVR in HUMAN mUSDC. expectedDailyLvr()/poolValue() work in RAW micro-units
  // (6 dp): the old code printed the raw value with an "mUSDC" label — 1,000,000x
  // too big (10,177,291 "mUSDC" on a 19.66 mUSDC pool, market 133632560351289,
  // verified live 8 Dec 2026). Divide by 1e6, and show the share on the
  // user's stake (stake now follows the trade input, see market/[id]/page).
  const lvr = (() => {
    try {
      const remaining = Math.max(market.endTs.toNumber() - Math.floor(Date.now() / 1000), 0);
      const lZero = i80f48ToNumber(market.lZero);
      const lEff = lZero * Math.sqrt(Math.max(remaining, 1));
      const poolHuman = poolValue(st.price, lEff) / 1e6;
      const dailyHuman = expectedDailyLvr(st.price, lEff, remaining) / 1e6;
      const stakeShare = poolHuman > 0 ? Math.min(Math.max(stake, 0) / poolHuman, 1) : 0;
      return { daily: dailyHuman, onStake: dailyHuman * stakeShare, pool: poolHuman };
    } catch {
      return { daily: NaN, onStake: NaN, pool: NaN };
    }
  })();

  return (
    <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-6">
      <h3 className="text-lg font-semibold">Perps vs pm-AMM payoff (per {stake} mUSDC stake)</h3>
      <p className="mt-1 text-sm text-zinc-400">
        A 5x perp is liquidated at −20% and keeps losing past it. A pm-AMM YES token can never
        lose more than the stake — and pays 1 mUSDC per token if it wins.
      </p>
      <svg viewBox={`0 0 ${W} ${H}`} className="mt-4 w-full">
        <line x1={PAD} y1={H - PAD} x2={W - PAD} y2={H - PAD} stroke="#3f3f46" />
        <line x1={PAD} y1={PAD} x2={PAD} y2={H - PAD} stroke="#3f3f46" />
        <path d={line(payoff.perpPts)} fill="none" stroke="#f43f5e" strokeWidth={2} />
        <path d={line(payoff.pts)} fill="none" stroke="#10b981" strokeWidth={2} />
        <text x={W - PAD} y={PAD - 6} fill="#f43f5e" fontSize={11} textAnchor="end">5x perp (liquidates −20%)</text>
        <text x={W - PAD} y={PAD + 10} fill="#10b981" fontSize={11} textAnchor="end">pm-AMM YES token</text>
        <text x={W / 2} y={H - 6} fill="#71717a" fontSize={11} textAnchor="middle">underlying move vs strike →</text>
      </svg>

      <h3 className="mt-6 text-lg font-semibold">Dynamic liquidity L_eff = L0·√(T−t)</h3>
      <p className="mt-1 text-sm text-zinc-400">
        Liquidity decays to zero at expiry — prices move faster near the end (uniform LVR).
        {Number.isFinite(lvr.daily)
          ? ` Estimated daily LVR: ${lvr.daily.toFixed(2)} mUSDC on a ${lvr.pool.toFixed(2)} mUSDC pool — ≈ ${lvr.onStake.toFixed(2)} mUSDC/day on your ${stake} mUSDC stake.`
          : ""}
      </p>
      <svg viewBox={`0 0 ${W} ${H}`} className="mt-4 w-full">
        <line x1={PAD} y1={H - PAD} x2={W - PAD} y2={H - PAD} stroke="#3f3f46" />
        <line x1={PAD} y1={PAD} x2={PAD} y2={H - PAD} stroke="#3f3f46" />
        <path d={line(lCurve)} fill="none" stroke="#f59e0b" strokeWidth={2} />
        <text x={W / 2} y={H - 6} fill="#71717a" fontSize={11} textAnchor="middle">time → expiry</text>
        <text x={PAD + 4} y={PAD + 10} fill="#f59e0b" fontSize={11}>L_eff</text>
      </svg>
    </div>
  );
}
