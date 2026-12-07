/**
 * Tests for pm-amm-helpers — the exact swap math the UI quotes against.
 *
 * These tests pin the two behaviours that cost real money if wrong:
 *  1. marketState() rescales reserves to `now` (L_eff decay) — quoting
 *     stored reserves would over-promise output by a few %.
 *  2. quoteSwap() is the ONLY quoting path — it includes the 2% fee and
 *     the accrual rescale. estimateSwapOutput must never be used
 *     (SlippageExceeded 6007 on idle markets).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { bn, type MarketAccount } from "@pm-amm/sdk";
import { marketState, minOutput, quoteSwap } from "../src/lib/pm-amm-helpers";

/** i80f48 fixed-point value for a plain number. */
const i80 = (n: number) => new bn(n).mul(new bn(2).pow(new bn(48)));
const u64 = (n: number) => new bn(n);

const NOW = 1_796_342_400; // 2026-12-04T00:00:00Z

function fakeMarket(overrides: {
  endTs?: number;
  lastAccrualTs?: number;
  lZero?: number;
  reserveYes?: number;
  reserveNo?: number;
  winningSide?: number;
  resolved?: boolean;
}): MarketAccount {
  const endTs = overrides.endTs ?? NOW + 900;
  const lastAccrualTs = overrides.lastAccrualTs ?? NOW;
  // Realistic scale: a 20 mUSDC seed = 20,000,000 raw units per side.
  // The reserves must satisfy the curve invariant at u=0: x = y = L*φ(0)
  // with φ(0) ≈ 0.39894, so with 900s left L_eff ≈ 50.13M and
  // lZero = L_eff / sqrt(900) ≈ 1,671,074. Arbitrary reserves (e.g. 50 raw
  // units) break the invariant and make every quote 0 or nonsense.
  return {
    authority: undefined,
    marketId: u64(1),
    collateralMint: undefined,
    yesMint: undefined,
    noMint: undefined,
    vault: undefined,
    startTs: u64(NOW),
    endTs: u64(endTs),
    lZero: i80(overrides.lZero ?? 1_671_074),
    reserveYes: i80(overrides.reserveYes ?? 20_000_000),
    reserveNo: i80(overrides.reserveNo ?? 20_000_000),
    lastAccrualTs: u64(lastAccrualTs),
    cumYesPerShare: u64(0),
    cumNoPerShare: u64(0),
    totalYesDistributed: u64(0),
    totalNoDistributed: u64(0),
    totalLpShares: u64(0),
    resolved: overrides.resolved ?? false,
    winningSide: overrides.winningSide ?? 0,
    bump: 0,
    name: [],
    initialPriceBps: 5000,
    group: undefined,
    unclaimedExcessYes: u64(0),
    unclaimedExcessNo: u64(0),
  } as unknown as MarketAccount;
}

describe("marketState", () => {
  it("50/50 reserves price at 0.5", () => {
    const s = marketState(fakeMarket({}), NOW);
    // i80f48 conversion noise (~5e-10) — assert within tolerance, not exact.
    assert.ok(Math.abs(s.price - 0.5) < 1e-6, `price ${s.price}`);
    assert.equal(s.expired, false);
    assert.equal(s.resolved, false);
    assert.equal(s.winner, null);
    assert.equal(s.secondsLeft, 900);
  });

  it("skewed reserves move the price (price = Φ((y−x)/L))", () => {
    // More YES reserve than NO reserve => (y−x) < 0 => YES price < 0.5.
    const s = marketState(fakeMarket({ reserveYes: 24_000_000, reserveNo: 16_000_000 }), NOW);
    assert.ok(s.price < 0.5, `expected price < 0.5, got ${s.price}`);
    const s2 = marketState(fakeMarket({ reserveYes: 16_000_000, reserveNo: 24_000_000 }), NOW);
    assert.ok(s2.price > 0.5, `expected price > 0.5, got ${s2.price}`);
  });

  it("L_eff decays as expiry approaches (sqrt of time left)", () => {
    const far = marketState(fakeMarket({}), NOW);
    const near = marketState(fakeMarket({}), NOW + 800); // 100s left
    assert.ok(near.lEff < far.lEff, `L_eff should decay: ${near.lEff} !< ${far.lEff}`);
    // L_eff = 1,671,074 * sqrt(remaining): far = 1,671,074*30 = 50,132,220,
    // near = 1,671,074*10 = 16,710,740.
    assert.ok(Math.abs(far.lEff - 50_132_220) < 100, `far L_eff ${far.lEff}`);
    assert.ok(Math.abs(near.lEff - 16_710_740) < 100, `near L_eff ${near.lEff}`);
  });

  it("expired market reports expired + 0 seconds left", () => {
    const s = marketState(fakeMarket({ endTs: NOW - 10 }), NOW);
    assert.equal(s.expired, true);
    assert.equal(s.secondsLeft, 0);
  });

  it("resolved YES prices at 1, resolved NO at 0", () => {
    assert.equal(marketState(fakeMarket({ resolved: true, winningSide: 1 }), NOW).price, 1);
    assert.equal(marketState(fakeMarket({ resolved: true, winningSide: 2 }), NOW).price, 0);
    assert.equal(marketState(fakeMarket({ resolved: true, winningSide: 1 }), NOW).winner, "yes");
    assert.equal(marketState(fakeMarket({ resolved: true, winningSide: 2 }), NOW).winner, "no");
  });
});

describe("quoteSwap", () => {
  const market = fakeMarket({});

  it("usdcToYes charges exactly the 2% fee on the input leg", () => {
    const q = quoteSwap(market, "usdcToYes", 5_000_000, NOW);
    // `out` is YES tokens (1 YES redeems 1 raw USDC if YES wins), so at a
    // ~0.5 price 5M USDC buys ~9M YES — out > input is CORRECT here.
    // avgPrice is YES tokens per USDC: ~2 at 0.5, less after fee + curve.
    assert.ok(q.out > 0, "output must be positive");
    assert.ok(q.avgPrice > 1 && q.avgPrice < 2, `avgPrice ${q.avgPrice}`);
    assert.equal(q.fee, 100_000, "fee must be exactly the 2% input fee");
  });

  it("usdcToNo is symmetric to usdcToYes on a 50/50 market", () => {
    const yes = quoteSwap(market, "usdcToYes", 5_000_000, NOW);
    const no = quoteSwap(market, "usdcToNo", 5_000_000, NOW);
    assert.equal(yes.out, no.out);
    assert.equal(yes.fee, no.fee);
  });

  it("YES<->NO swaps are free (no USDC leg, no fee)", () => {
    assert.equal(quoteSwap(market, "yesToNo", 1_000_000, NOW).fee, 0);
    assert.equal(quoteSwap(market, "noToYes", 1_000_000, NOW).fee, 0);
    assert.ok(quoteSwap(market, "yesToNo", 1_000_000, NOW).out > 0);
  });

  it("sell legs charge the fee on the output leg", () => {
    const q = quoteSwap(market, "yesToUsdc", 1_000_000, NOW);
    assert.ok(q.out > 0);
    assert.ok(q.fee > 0, "sell leg must charge the 2% output fee");
  });

  it("all six directions return positive output on a live market", () => {
    for (const dir of [
      "usdcToYes",
      "usdcToNo",
      "yesToUsdc",
      "noToUsdc",
      "yesToNo",
      "noToYes",
    ] as const) {
      const q = quoteSwap(market, dir, 1_000_000, NOW);
      assert.ok(q.out > 0, `${dir} output must be positive`);
    }
  });

  it("larger input gets worse average price (curve, not a flat rate)", () => {
    const small = quoteSwap(market, "usdcToYes", 100_000, NOW);
    const big = quoteSwap(market, "usdcToYes", 20_000_000, NOW);
    assert.ok(big.avgPrice < small.avgPrice, "big trades must get worse prices");
  });

  it("throws on resolved and expired markets (no swaps)", () => {
    assert.throws(() => quoteSwap(fakeMarket({ resolved: true, winningSide: 1 }), "usdcToYes", 1_000_000, NOW), /resolved or expired/);
    assert.throws(() => quoteSwap(fakeMarket({ endTs: NOW - 1 }), "usdcToYes", 1_000_000, NOW), /resolved or expired/);
  });
});

describe("minOutput", () => {
  it("defaults to 1% slippage tolerance", () => {
    assert.equal(minOutput({ out: 1_000_000, fee: 0, avgPrice: 1 }), 990_000);
  });

  it("honours a custom slippage tolerance", () => {
    assert.equal(minOutput({ out: 1_000_000, fee: 0, avgPrice: 1 }, 50), 995_000);
    assert.equal(minOutput({ out: 1_000_000, fee: 0, avgPrice: 1 }, 0), 1_000_000);
  });
});
