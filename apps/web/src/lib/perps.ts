/**
 * StrikePulse perps leg — live perps market data + a hedge simulator.
 *
 * HONESTY LABEL (read first): StrikePulse itself is a devnet prediction
 * market (Pyth / Hermes, PDA resolver). This module adds a PERPS leg in
 * two honest parts and NOTHING ELSE:
 *
 *  1. LIVE PERPS MARKET DATA — real OKX perpetual-swap data (mark price,
 *     funding rate, open interest) for SOL / BTC / ETH, fetched from the
 *     free, keyless OKX public API. It is a MAINNET READ-ONLY REFERENCE:
 *     it shows the real perps market for the same assets StrikePulse
 *     prices. It never claims to be StrikePulse or Solana-on-chain data.
 *  2. HEDGE SIMULATOR — pure, deterministic math (no network, no wallet,
 *     no transaction) that prices a long/short perp hedge against a YES/NO
 *     prediction leg from a live mark price: hedge PnL, funding cost,
 *     liquidation price, and the combined prediction + hedge outcome.
 *     It is labelled SIMULATION everywhere: it places NO real perp trade,
 *     opens NO position, and moves NO funds. The result objects carry
 *     `simulation: true` so no consumer can mistake them for a fill.
 *
 * Why simulation, not a real on-chain hedge (8 Dec 2026 assessment):
 * Drift / Phoenix devnet hedging needs a new on-chain SDK dependency
 * (@drift-labs/sdk or Phoenix SDK), a wallet-signed transaction flow, and
 * devnet program interaction that cannot be verified without a local
 * build/test loop — and the Drift data API is unresponsive since the
 * original Drift program paused. Committing untested on-chain code hours
 * before the 9 Dec 04:00 WIB deadline would risk the already-working demo.
 * The simulator + live data is the largest honest perps element that can
 * ship, be unit-tested, and be verified live before the deadline.
 *
 * Sources (free, no API key, verified live 8 Dec 2026):
 *  - OKX mark price:   GET https://www.okx.com/api/v5/public/mark-price
 *                       ?instType=SWAP&uly=SOL-USDT
 *                       -> {"code":"0","data":[{"markPx":"59.34",...}]}
 *  - OKX funding rate: GET https://www.okx.com/api/v5/public/funding-rate
 *                       ?instId=SOL-USDT-SWAP
 *                       -> {"code":"0","data":[{"fundingRate":"0.0000536",
 *                           "nextFundingTime":"1796716800000",...}]}
 *  - OKX open interest: GET https://www.okx.com/api/v5/public/open-interest
 *                       ?instType=SWAP&uly=SOL-USDT
 *                       -> {"code":"0","data":[{"oiUsd":"154793493.0",...}]}
 *  Funding settles every 8 h on OKX; `fundingRate` below is per period.
 *
 * No new npm dependencies — global fetch only. Follows the
 * lib/liquidations.ts pattern (exported normalizers, injectable fetch for
 * tests, in-memory last-known-good fallback, never fabricates numbers).
 */

export const PERPS_ASSETS = ["SOL", "BTC", "ETH"] as const;
export type PerpsAsset = (typeof PERPS_ASSETS)[number];
export type HedgeDirection = "long" | "short";

const OKX_MARK_PRICE = "https://www.okx.com/api/v5/public/mark-price";
const OKX_FUNDING_RATE = "https://www.okx.com/api/v5/public/funding-rate";
const OKX_OPEN_INTEREST = "https://www.okx.com/api/v5/public/open-interest";
const FETCH_TIMEOUT_MS = 8000;
/** OKX maintenance margin rate assumption for the simulator (0.5%). */
export const DEFAULT_MAINTENANCE_MARGIN_RATE = 0.005;
/** OKX funding settles every 8 h: 3 periods per day. */
export const FUNDING_PERIODS_PER_DAY = 3;

const DISCLAIMER =
  "Live OKX perps reference (mainnet, read-only) + hedge SIMULATION. " +
  "StrikePulse demo runs on devnet; the simulator is a calculation from " +
  "live prices — it places no real perp trade and opens no position.";

export interface SourceStatus {
  ok: boolean;
  count: number;
  error?: string;
}

export interface PerpsMarketData {
  asset: PerpsAsset;
  /** OKX perpetual mark price (USD). */
  markPrice: number;
  /** Funding rate per 8 h period (e.g. 0.0000536). Positive: longs pay shorts. */
  fundingRate: number;
  /** Same rate annualized, percent per year (rate * 3 * 365 * 100). */
  fundingRateAnnualizedPct: number;
  /** Epoch ms of the next funding settlement. */
  nextFundingTime: number;
  /** Open interest in USD. */
  openInterestUsd: number;
  /** ISO timestamp of this fetch. */
  fetchedAt: string;
}

export interface PerpsSnapshot {
  assets: PerpsMarketData[];
  /** "okx" = live, "cache" = last-known-good, "none" = nothing available. */
  source: "okx" | "cache" | "none";
  /** True when served from cache because the live source failed. */
  stale: boolean;
  /** ISO timestamp of the cached payload, null when nothing was cached. */
  cachedAt: string | null;
  okx: SourceStatus;
  /** What the hedge simulator is, in one place, for API readers. */
  hedgeSimulator: {
    label: string;
    module: string;
    functions: string[];
  };
  note: string;
}

type FetchImpl = typeof fetch;

interface CachedPayload {
  savedAt: number;
  assets: PerpsMarketData[];
}

let memoryCache: CachedPayload | null = null;

/** Test helper: drop the in-memory cache. */
export function clearPerpsMemoryCache(): void {
  memoryCache = null;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function toFiniteNumber(v: unknown): number | null {
  const n = typeof v === "string" || typeof v === "number" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

async function fetchJson(
  fetchImpl: FetchImpl,
  url: string,
  timeoutMs: number = FETCH_TIMEOUT_MS,
): Promise<unknown> {
  const res = await fetchImpl(url, {
    headers: {
      Accept: "application/json",
      "User-Agent": "StrikePulse/1.0 perps-feed",
    },
    signal: AbortSignal.timeout(timeoutMs),
    // cache: "no-store" — Next.js 14 caches fetch() in the Data Cache by
    // default, so without this the first OKX snapshot after deploy was
    // served frozen forever (byte-identical mark price / funding / OI
    // across fetches, only fetchedAt moving). Same guard as venues.ts.
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as unknown;
}

/* ------------------------- OKX normalizers ------------------------- */

/**
 * Normalize one OKX mark-price response. Real shape (verified 8 Dec 2026):
 * {"code":"0","data":[{"instId":"SOL-USDT-SWAP","markPx":"59.34",
 * "ts":"1796684895284"}]}
 */
export function normalizeOkxMarkPrice(payload: unknown): number | null {
  if (!isRecord(payload) || payload.code !== "0" || !Array.isArray(payload.data)) return null;
  const row = payload.data[0];
  if (!isRecord(row)) return null;
  const px = toFiniteNumber(row.markPx);
  return px !== null && px > 0 ? px : null;
}

/**
 * Normalize one OKX funding-rate response. Real shape (verified 8 Dec 2026):
 * {"code":"0","data":[{"fundingRate":"0.0000536129126908",
 * "nextFundingTime":"1796716800000","instId":"SOL-USDT-SWAP",...}]}
 */
export function normalizeOkxFunding(payload: unknown): {
  fundingRate: number;
  nextFundingTime: number;
} | null {
  if (!isRecord(payload) || payload.code !== "0" || !Array.isArray(payload.data)) return null;
  const row = payload.data[0];
  if (!isRecord(row)) return null;
  const rate = toFiniteNumber(row.fundingRate);
  const next = toFiniteNumber(row.nextFundingTime);
  if (rate === null || next === null || next <= 0) return null;
  return { fundingRate: rate, nextFundingTime: next };
}

/**
 * Normalize one OKX open-interest response. Real shape (verified 8 Dec 2026):
 * {"code":"0","data":[{"oiUsd":"154793493.0011000367846",...}]}
 */
export function normalizeOkxOpenInterest(payload: unknown): number | null {
  if (!isRecord(payload) || payload.code !== "0" || !Array.isArray(payload.data)) return null;
  const row = payload.data[0];
  if (!isRecord(row)) return null;
  const oi = toFiniteNumber(row.oiUsd);
  return oi !== null && oi >= 0 ? oi : null;
}

/** Funding rate per 8 h period -> percent per year. */
export function annualizeFundingRate(ratePerPeriod: number): number {
  return ratePerPeriod * FUNDING_PERIODS_PER_DAY * 365 * 100;
}

/* ------------------------- hedge simulator ------------------------- */

export interface HedgeLegInput {
  direction: HedgeDirection;
  /** Notional size in USD. Must be > 0. */
  sizeUsd: number;
  /** Entry price in USD. Must be > 0. */
  entryPrice: number;
  /** Leverage, >= 1. 1x = no liquidation. */
  leverage: number;
  /** Funding rate per 8 h period (signed). Defaults to 0. */
  fundingRatePerPeriod?: number;
  /** How many 8 h funding periods the hedge is held. Defaults to 0. */
  fundingPeriods?: number;
  /** Maintenance margin rate, e.g. 0.005. Defaults to 0.005. */
  maintenanceMarginRate?: number;
}

export interface HedgeResult {
  direction: HedgeDirection;
  sizeUsd: number;
  entryPrice: number;
  markPrice: number;
  leverage: number;
  /** Margin posted = size / leverage. */
  marginUsd: number;
  /** Mark-to-market PnL in USD (before funding). */
  pnlUsd: number;
  /**
   * Funding cost in USD: positive = the hedger PAYS, negative = RECEIVES.
   * Longs pay when the rate is positive; shorts receive.
   */
  fundingCostUsd: number;
  /** pnlUsd - fundingCostUsd. */
  netPnlUsd: number;
  /** netPnlUsd / marginUsd * 100. */
  roiPct: number;
  /** Isolated liquidation price, or null at 1x leverage (no liquidation). */
  liquidationPrice: number | null;
  /** Always true: this is a calculation, never a trade. */
  simulation: true;
}

export interface PredictionLegInput {
  side: "yes" | "no";
  /** Stake in USD. Must be > 0. */
  stakeUsd: number;
  /** Price paid per share, (0, 1]. A YES share pays 1 if YES wins. */
  entryPrice: number;
  /** Price strike the market resolves against. Must be > 0. */
  strike: number;
}

export interface HedgeSimulation extends HedgeResult {
  asset: PerpsAsset;
  prediction: {
    side: "yes" | "no";
    stakeUsd: number;
    entryPrice: number;
    strike: number;
    /** markPrice >= strike at the simulated resolution. */
    resolvesYes: boolean;
    won: boolean;
    payoutUsd: number;
    pnlUsd: number;
  };
  /** prediction.pnlUsd + hedge netPnlUsd. */
  combinedPnlUsd: number;
  /**
   * Share of the prediction loss offset by the hedge, in percent — null
   * when the prediction leg did not lose. > 100 means the hedge gained
   * more than the prediction leg lost; negative means the hedge added
   * to the loss.
   */
  hedgeOffsetsPct: number | null;
  note: string;
}

/**
 * The hedge that offsets a prediction leg: a YES holder loses when the
 * price falls, so the offsetting hedge is SHORT; a NO holder hedges LONG.
 */
export function suggestHedgeDirection(side: "yes" | "no"): HedgeDirection {
  return side === "yes" ? "short" : "long";
}

function requirePositive(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be a finite number > 0, got ${value}`);
  }
}

function requireNonNegative(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name} must be a finite number >= 0, got ${value}`);
  }
}

/**
 * Price one perp hedge leg at a live mark price. Pure math — no network,
 * no wallet, no transaction. The returned object is a SIMULATION.
 */
export function computeHedge(leg: HedgeLegInput, markPrice: number): HedgeResult {
  requirePositive(leg.sizeUsd, "sizeUsd");
  requirePositive(leg.entryPrice, "entryPrice");
  requirePositive(markPrice, "markPrice");
  if (!Number.isFinite(leg.leverage) || leg.leverage < 1) {
    throw new RangeError(`leverage must be >= 1, got ${leg.leverage}`);
  }
  const fundingRate = leg.fundingRatePerPeriod ?? 0;
  const fundingPeriods = leg.fundingPeriods ?? 0;
  const mmr = leg.maintenanceMarginRate ?? DEFAULT_MAINTENANCE_MARGIN_RATE;
  if (!Number.isFinite(fundingRate)) throw new RangeError(`fundingRatePerPeriod must be finite, got ${fundingRate}`);
  requireNonNegative(fundingPeriods, "fundingPeriods");
  if (!Number.isFinite(mmr) || mmr < 0 || mmr >= 0.5) {
    throw new RangeError(`maintenanceMarginRate must be in [0, 0.5), got ${mmr}`);
  }

  const sign = leg.direction === "long" ? 1 : -1;
  const pnlUsd = (sign * (markPrice - leg.entryPrice) * leg.sizeUsd) / leg.entryPrice;
  const fundingCostUsd = sign * leg.sizeUsd * fundingRate * fundingPeriods;
  const marginUsd = leg.sizeUsd / leg.leverage;
  const netPnlUsd = pnlUsd - fundingCostUsd;
  const liquidationPrice =
    leg.leverage <= 1
      ? null
      : leg.direction === "long"
        ? leg.entryPrice * (1 - 1 / leg.leverage + mmr)
        : leg.entryPrice * (1 + 1 / leg.leverage - mmr);

  return {
    direction: leg.direction,
    sizeUsd: leg.sizeUsd,
    entryPrice: leg.entryPrice,
    markPrice,
    leverage: leg.leverage,
    marginUsd,
    pnlUsd,
    fundingCostUsd,
    netPnlUsd,
    roiPct: (netPnlUsd / marginUsd) * 100,
    liquidationPrice,
    simulation: true,
  };
}

/**
 * Simulate a prediction leg hedged by a perp leg, resolved at the given
 * live mark price: YES wins when markPrice >= strike. The prediction
 * payout follows pm-AMM semantics — a share pays 1 when its side wins,
 * 0 otherwise — so payout = stake / entryPrice on a win.
 */
export function simulateHedge(
  asset: PerpsAsset,
  prediction: PredictionLegInput,
  hedge: HedgeLegInput,
  markPrice: number,
): HedgeSimulation {
  requirePositive(prediction.stakeUsd, "stakeUsd");
  requirePositive(prediction.strike, "strike");
  if (
    !Number.isFinite(prediction.entryPrice) ||
    prediction.entryPrice <= 0 ||
    prediction.entryPrice > 1
  ) {
    throw new RangeError(`prediction entryPrice must be in (0, 1], got ${prediction.entryPrice}`);
  }
  const hedgeResult = computeHedge(hedge, markPrice);
  const resolvesYes = markPrice >= prediction.strike;
  const won = (prediction.side === "yes") === resolvesYes;
  const payoutUsd = won ? prediction.stakeUsd / prediction.entryPrice : 0;
  const predictionPnlUsd = payoutUsd - prediction.stakeUsd;
  const combinedPnlUsd = predictionPnlUsd + hedgeResult.netPnlUsd;
  const hedgeOffsetsPct =
    predictionPnlUsd < 0 ? (hedgeResult.netPnlUsd / -predictionPnlUsd) * 100 : null;

  return {
    ...hedgeResult,
    asset,
    prediction: {
      side: prediction.side,
      stakeUsd: prediction.stakeUsd,
      entryPrice: prediction.entryPrice,
      strike: prediction.strike,
      resolvesYes,
      won,
      payoutUsd,
      pnlUsd: predictionPnlUsd,
    },
    combinedPnlUsd,
    hedgeOffsetsPct,
    note:
      "SIMULATION — not a real perp trade. Resolved at the live mark " +
      "price against the strike; no position is opened and no funds move.",
  };
}

/* --------------------------- live snapshot --------------------------- */

async function fetchAsset(
  fetchImpl: FetchImpl,
  asset: PerpsAsset,
): Promise<{ data: PerpsMarketData | null; error?: string }> {
  try {
    const [mark, funding, oi] = await Promise.all([
      fetchJson(fetchImpl, `${OKX_MARK_PRICE}?instType=SWAP&uly=${asset}-USDT`),
      fetchJson(fetchImpl, `${OKX_FUNDING_RATE}?instId=${asset}-USDT-SWAP`),
      fetchJson(fetchImpl, `${OKX_OPEN_INTEREST}?instType=SWAP&uly=${asset}-USDT`),
    ]);
    const markPrice = normalizeOkxMarkPrice(mark);
    const fundingInfo = normalizeOkxFunding(funding);
    const openInterestUsd = normalizeOkxOpenInterest(oi);
    if (markPrice === null || fundingInfo === null || openInterestUsd === null) {
      return { data: null, error: "incomplete OKX payload for " + asset };
    }
    return {
      data: {
        asset,
        markPrice,
        fundingRate: fundingInfo.fundingRate,
        fundingRateAnnualizedPct: annualizeFundingRate(fundingInfo.fundingRate),
        nextFundingTime: fundingInfo.nextFundingTime,
        openInterestUsd,
        fetchedAt: new Date().toISOString(),
      },
    };
  } catch (e) {
    return { data: null, error: e instanceof Error ? e.message : String(e) };
  }
}

const HEDGE_SIMULATOR_DOC: PerpsSnapshot["hedgeSimulator"] = {
  label: "SIMULATION — not a real perp trade",
  module: "apps/web/src/lib/perps.ts",
  functions: ["computeHedge", "simulateHedge", "suggestHedgeDirection"],
};

/**
 * Fetch the live perps snapshot (OKX mark price + funding + open interest
 * for SOL / BTC / ETH). On total live failure, serve the in-memory
 * last-known-good payload with stale: true. Never fabricates numbers.
 */
export async function getPerpsSnapshot(opts?: {
  fetchImpl?: FetchImpl;
  assets?: PerpsAsset[];
}): Promise<PerpsSnapshot> {
  const fetchImpl: FetchImpl = opts?.fetchImpl ?? fetch;
  const assets = opts?.assets ?? [...PERPS_ASSETS];
  const results = await Promise.all(assets.map((a) => fetchAsset(fetchImpl, a)));
  const live = results
    .map((r) => r.data)
    .filter((d): d is PerpsMarketData => d !== null);
  const errors = results
    .map((r, i) => (r.data === null ? `${assets[i]}: ${r.error ?? "unknown"}` : null))
    .filter((e): e is string => e !== null);
  const ok = live.length > 0;

  if (ok) {
    memoryCache = { savedAt: Date.now(), assets: live };
    return {
      assets: live,
      source: "okx",
      stale: false,
      cachedAt: new Date(memoryCache.savedAt).toISOString(),
      okx: { ok: errors.length === 0, count: live.length, error: errors.join("; ") || undefined },
      hedgeSimulator: { ...HEDGE_SIMULATOR_DOC },
      note: DISCLAIMER,
    };
  }

  if (memoryCache) {
    return {
      assets: memoryCache.assets,
      source: "cache",
      stale: true,
      cachedAt: new Date(memoryCache.savedAt).toISOString(),
      okx: { ok: false, count: 0, error: errors.join("; ") || "OKX unreachable" },
      hedgeSimulator: { ...HEDGE_SIMULATOR_DOC },
      note: `${DISCLAIMER} Live OKX fetch failed; serving last-known-good cache.`,
    };
  }

  return {
    assets: [],
    source: "none",
    stale: false,
    cachedAt: null,
    okx: { ok: false, count: 0, error: errors.join("; ") || "OKX unreachable" },
    hedgeSimulator: { ...HEDGE_SIMULATOR_DOC },
    note:
      `${DISCLAIMER} Live OKX fetch failed and no cached payload exists yet. ` +
      "No numbers are shown rather than fabricated ones.",
  };
}
