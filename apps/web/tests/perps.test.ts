/**
 * Tests for perps.ts — OKX normalizers, hedge math, the hedge simulator,
 * and the live snapshot with stubbed fetch. Uses only stubbed fetch calls
 * (no network, no API keys) and the real OKX payload shapes verified live
 * 8 Dec 2026 (SOL mark 59.34, funding 0.0000536129126908, OI $154,793,493).
 */
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  annualizeFundingRate,
  clearPerpsMemoryCache,
  computeHedge,
  getPerpsSnapshot,
  normalizeOkxFunding,
  normalizeOkxMarkPrice,
  normalizeOkxOpenInterest,
  simulateHedge,
  suggestHedgeDirection,
} from "../src/lib/perps";

beforeEach(() => {
  clearPerpsMemoryCache();
});

function stubResponse(payload: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => payload,
  } as unknown as Response;
}

function stubFetch(handler: (url: string) => Response | Promise<Response>): typeof fetch {
  return (async (input: unknown) => handler(String(input))) as unknown as typeof fetch;
}

const OKX_MARK_SOL = {
  code: "0",
  msg: "",
  data: [{ instId: "SOL-USDT-SWAP", instType: "SWAP", markPx: "59.34", ts: "1796684895284" }],
};

const OKX_FUNDING_SOL = {
  code: "0",
  msg: "",
  data: [
    {
      fundingRate: "0.0000536129126908",
      fundingTime: "1796688000000",
      instId: "SOL-USDT-SWAP",
      instType: "SWAP",
      nextFundingRate: "",
      nextFundingTime: "1796716800000",
      ts: "1796684828815",
    },
  ],
};

const OKX_OI_SOL = {
  code: "0",
  msg: "",
  data: [
    {
      instId: "SOL-USDT-SWAP",
      instType: "SWAP",
      oi: "2609025.67000000062",
      oiCcy: "2609025.67000000062",
      oiUsd: "154793493.0011000367846",
      ts: "1796684898234",
    },
  ],
};

function okxStub(url: string): Response {
  if (url.includes("mark-price")) return stubResponse(OKX_MARK_SOL);
  if (url.includes("funding-rate")) return stubResponse(OKX_FUNDING_SOL);
  if (url.includes("open-interest")) return stubResponse(OKX_OI_SOL);
  throw new Error(`unexpected URL ${url}`);
}

describe("normalizeOkxMarkPrice", () => {
  it("parses the real OKX shape", () => {
    assert.equal(normalizeOkxMarkPrice(OKX_MARK_SOL), 59.34);
  });

  it("returns null on non-zero code, missing data, or bad price", () => {
    assert.equal(normalizeOkxMarkPrice({ code: "50014", data: [] }), null);
    assert.equal(normalizeOkxMarkPrice({ code: "0", data: [] }), null);
    assert.equal(
      normalizeOkxMarkPrice({ code: "0", data: [{ markPx: "abc" }] }),
      null,
    );
    assert.equal(
      normalizeOkxMarkPrice({ code: "0", data: [{ markPx: "0" }] }),
      null,
    );
  });
});

describe("normalizeOkxFunding", () => {
  it("parses the real OKX shape: rate + next funding time", () => {
    const f = normalizeOkxFunding(OKX_FUNDING_SOL);
    assert.ok(f !== null);
    assert.ok(Math.abs(f.fundingRate - 0.0000536129126908) < 1e-12);
    assert.equal(f.nextFundingTime, 1796716800000);
  });

  it("returns null on non-zero code or missing fields", () => {
    assert.equal(normalizeOkxFunding({ code: "50014", data: [] }), null);
    assert.equal(
      normalizeOkxFunding({ code: "0", data: [{ fundingRate: "0.001" }] }),
      null,
    );
  });
});

describe("normalizeOkxOpenInterest", () => {
  it("parses the real OKX shape", () => {
    const oi = normalizeOkxOpenInterest(OKX_OI_SOL);
    assert.ok(oi !== null);
    assert.ok(Math.abs(oi - 154793493.0011) < 0.01);
  });

  it("returns null on non-zero code or negative OI", () => {
    assert.equal(normalizeOkxOpenInterest({ code: "50014", data: [] }), null);
    assert.equal(
      normalizeOkxOpenInterest({ code: "0", data: [{ oiUsd: "-1" }] }),
      null,
    );
  });
});

describe("annualizeFundingRate", () => {
  it("rate per 8h -> percent per year (x3 x365 x100)", () => {
    // 0.00005 per period ~= 5.475% / yr.
    assert.ok(Math.abs(annualizeFundingRate(0.00005) - 5.475) < 0.001);
    assert.equal(annualizeFundingRate(0), 0);
    assert.ok(annualizeFundingRate(-0.0001) < 0);
  });
});

describe("computeHedge", () => {
  it("long gains when the mark rises: $1000 @ 60 -> 66 = +$100", () => {
    const r = computeHedge({ direction: "long", sizeUsd: 1000, entryPrice: 60, leverage: 10 }, 66);
    assert.equal(r.pnlUsd, 100);
    assert.equal(r.marginUsd, 100);
    assert.equal(r.fundingCostUsd, 0);
    assert.equal(r.netPnlUsd, 100);
    assert.equal(r.roiPct, 100);
    assert.equal(r.simulation, true);
  });

  it("short mirrors the long: $1000 @ 60 -> 54 = +$100", () => {
    const r = computeHedge({ direction: "short", sizeUsd: 1000, entryPrice: 60, leverage: 10 }, 54);
    assert.equal(r.pnlUsd, 100);
  });

  it("long loses when the mark falls", () => {
    const r = computeHedge({ direction: "long", sizeUsd: 1000, entryPrice: 60, leverage: 5 }, 54);
    assert.equal(r.pnlUsd, -100);
    assert.equal(r.marginUsd, 200);
    assert.equal(r.roiPct, -50);
  });

  it("funding: longs pay when the rate is positive, shorts receive", () => {
    const leg = { sizeUsd: 1000, entryPrice: 60, leverage: 10, fundingRatePerPeriod: 0.00005, fundingPeriods: 3 };
    const long = computeHedge({ ...leg, direction: "long" }, 60);
    assert.ok(Math.abs(long.fundingCostUsd - 0.15) < 1e-9);
    assert.ok(Math.abs(long.netPnlUsd - -0.15) < 1e-9);
    const short = computeHedge({ ...leg, direction: "short" }, 60);
    assert.ok(Math.abs(short.fundingCostUsd - -0.15) < 1e-9);
    assert.ok(Math.abs(short.netPnlUsd - 0.15) < 1e-9);
  });

  it("liquidation price follows the isolated formula; 1x has none", () => {
    // long 10x, mmr 0.005: 60 * (1 - 0.1 + 0.005) = 54.30
    const long = computeHedge({ direction: "long", sizeUsd: 1000, entryPrice: 60, leverage: 10 }, 60);
    assert.ok(long.liquidationPrice !== null);
    assert.ok(Math.abs(long.liquidationPrice - 54.3) < 1e-9);
    // short 10x: 60 * (1 + 0.1 - 0.005) = 65.70
    const short = computeHedge({ direction: "short", sizeUsd: 1000, entryPrice: 60, leverage: 10 }, 60);
    assert.ok(short.liquidationPrice !== null);
    assert.ok(Math.abs(short.liquidationPrice - 65.7) < 1e-9);
    const spot = computeHedge({ direction: "long", sizeUsd: 1000, entryPrice: 60, leverage: 1 }, 60);
    assert.equal(spot.liquidationPrice, null);
  });

  it("rejects invalid inputs instead of computing garbage", () => {
    assert.throws(
      () => computeHedge({ direction: "long", sizeUsd: 0, entryPrice: 60, leverage: 10 }, 60),
      RangeError,
    );
    assert.throws(
      () => computeHedge({ direction: "long", sizeUsd: 1000, entryPrice: -1, leverage: 10 }, 60),
      RangeError,
    );
    assert.throws(
      () => computeHedge({ direction: "long", sizeUsd: 1000, entryPrice: 60, leverage: 0.5 }, 60),
      RangeError,
    );
    assert.throws(
      () => computeHedge({ direction: "long", sizeUsd: 1000, entryPrice: 60, leverage: 10 }, 0),
      RangeError,
    );
    assert.throws(
      () =>
        computeHedge(
          { direction: "long", sizeUsd: 1000, entryPrice: 60, leverage: 10, fundingPeriods: -1 },
          60,
        ),
      RangeError,
    );
  });
});

describe("suggestHedgeDirection", () => {
  it("YES hedges short, NO hedges long", () => {
    assert.equal(suggestHedgeDirection("yes"), "short");
    assert.equal(suggestHedgeDirection("no"), "long");
  });
});

describe("simulateHedge", () => {
  it("YES + short hedge: price falls below strike, hedge offsets 83% of the loss", () => {
    const s = simulateHedge(
      "SOL",
      { side: "yes", stakeUsd: 100, entryPrice: 0.5, strike: 60 },
      { direction: "short", sizeUsd: 1000, entryPrice: 60, leverage: 10 },
      55,
    );
    assert.equal(s.prediction.resolvesYes, false);
    assert.equal(s.prediction.won, false);
    assert.equal(s.prediction.payoutUsd, 0);
    assert.equal(s.prediction.pnlUsd, -100);
    assert.ok(Math.abs(s.pnlUsd - 83.33333333333333) < 1e-9);
    assert.ok(Math.abs(s.combinedPnlUsd - -16.66666666666667) < 1e-9);
    assert.ok(s.hedgeOffsetsPct !== null);
    assert.ok(Math.abs(s.hedgeOffsetsPct - 83.33333333333333) < 1e-9);
    assert.equal(s.simulation, true);
    assert.match(s.note, /SIMULATION/);
  });

  it("YES wins when the mark is at/above the strike: payout = stake / entryPrice", () => {
    const s = simulateHedge(
      "SOL",
      { side: "yes", stakeUsd: 100, entryPrice: 0.5, strike: 60 },
      { direction: "short", sizeUsd: 1000, entryPrice: 60, leverage: 10 },
      60,
    );
    assert.equal(s.prediction.resolvesYes, true);
    assert.equal(s.prediction.won, true);
    assert.equal(s.prediction.payoutUsd, 200);
    assert.equal(s.prediction.pnlUsd, 100);
    assert.equal(s.hedgeOffsetsPct, null);
    assert.equal(s.combinedPnlUsd, 100); // hedge flat at entry
  });

  it("NO + long hedge: price rises above the strike, long offsets the NO loss", () => {
    const s = simulateHedge(
      "SOL",
      { side: "no", stakeUsd: 50, entryPrice: 0.5, strike: 60 },
      { direction: "long", sizeUsd: 500, entryPrice: 60, leverage: 5 },
      66,
    );
    assert.equal(s.prediction.resolvesYes, true);
    assert.equal(s.prediction.won, false);
    assert.equal(s.prediction.pnlUsd, -50);
    assert.equal(s.pnlUsd, 50);
    assert.ok(Math.abs(s.combinedPnlUsd) < 1e-9);
    assert.ok(s.hedgeOffsetsPct !== null);
    assert.ok(Math.abs(s.hedgeOffsetsPct - 100) < 1e-9);
  });

  it("rejects a prediction entry price outside (0, 1]", () => {
    assert.throws(
      () =>
        simulateHedge(
          "SOL",
          { side: "yes", stakeUsd: 100, entryPrice: 1.5, strike: 60 },
          { direction: "short", sizeUsd: 1000, entryPrice: 60, leverage: 10 },
          55,
        ),
      RangeError,
    );
  });
});

describe("getPerpsSnapshot", () => {
  it("merges mark + funding + OI for every asset from stubbed OKX", async () => {
    const snap = await getPerpsSnapshot({ fetchImpl: stubFetch(okxStub) });
    assert.equal(snap.source, "okx");
    assert.equal(snap.stale, false);
    assert.equal(snap.assets.length, 3);
    const sol = snap.assets.find((a) => a.asset === "SOL");
    assert.ok(sol);
    assert.equal(sol.markPrice, 59.34);
    assert.ok(Math.abs(sol.fundingRate - 0.0000536129126908) < 1e-12);
    assert.ok(Math.abs(sol.fundingRateAnnualizedPct - 5.8707) < 0.01);
    assert.equal(sol.nextFundingTime, 1796716800000);
    assert.ok(Math.abs(sol.openInterestUsd - 154793493.0011) < 0.01);
    assert.equal(snap.hedgeSimulator.label, "SIMULATION — not a real perp trade");
    assert.match(snap.note, /SIMULATION/);
  });

  it("serves the last-known-good cache (stale) when OKX fails", async () => {
    await getPerpsSnapshot({ fetchImpl: stubFetch(okxStub) });
    const failing: typeof fetch = (async () => {
      throw new Error("boom");
    }) as unknown as typeof fetch;
    const snap = await getPerpsSnapshot({ fetchImpl: failing });
    assert.equal(snap.source, "cache");
    assert.equal(snap.stale, true);
    assert.equal(snap.assets.length, 3);
    assert.ok(snap.cachedAt !== null);
  });

  it("returns empty + source none when OKX fails and nothing is cached", async () => {
    const failing: typeof fetch = (async () => {
      throw new Error("boom");
    }) as unknown as typeof fetch;
    const snap = await getPerpsSnapshot({ fetchImpl: failing });
    assert.equal(snap.source, "none");
    assert.equal(snap.assets.length, 0);
    assert.equal(snap.cachedAt, null);
  });

  it("respects an explicit asset subset", async () => {
    const snap = await getPerpsSnapshot({ fetchImpl: stubFetch(okxStub), assets: ["SOL"] });
    assert.equal(snap.assets.length, 1);
    assert.equal(snap.assets[0].asset, "SOL");
  });
});
