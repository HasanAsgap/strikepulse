/**
 * StrikePulse liquidations feed — real perps liquidation events with a
 * persistent last-known-good fallback.
 *
 * HONESTY LABEL: StrikePulse itself is a devnet prediction market (Pyth /
 * Hermes, PDA resolver) with zero-liquidation markets by design. There is
 * NO free, keyless, Solana-native liquidation API: the Drift data API
 * (mainnet-beta.api.drift.trade) is unresponsive since the original Drift
 * program paused, Bybit is CloudFront-blocked from this infra, and
 * CoinGlass / Coinalyze require an API key. So this feed is a MAINNET
 * READ-ONLY REFERENCE of real CEX perps liquidations (OKX first, Binance
 * second) — it shows where leveraged traders are actually being liquidated
 * on the same assets StrikePulse prices (SOL / BTC / ETH). It never
 * fabricates events and never claims to be StrikePulse or Solana-on-chain
 * liquidations. The UI must keep the "mainnet read-only reference, demo
 * devnet" label.
 *
 * Sources (both free, no API key, verified live 8 Dec 2026):
 *  1. OKX public liquidation orders:
 *     https://www.okx.com/api/v5/public/liquidation-orders
 *     ?instType=SWAP&uly=SOL-USDT&state=filled&limit=10
 *     Verified: returns {"code":"0","data":[{"details":[{bkPx, posSide,
 *     side, sz, ts}], "uly": "SOL-USDT"}]} — real filled liquidations.
 *  2. Binance public force orders (liquidations):
 *     https://fapi.binance.com/fapi/v1/allForceOrders?symbol=SOLUSDT&limit=10
 *     Known shape, but geo-blocked (HTTP 451) from this VM and from
 *     US-based Vercel regions — it is attempted as a fallback and its
 *     ok/fail status is reported honestly in the API response.
 *
 * Persistence (first tier that works wins):
 *  1. Vercel KV via its REST API (KV_REST_API_URL + KV_REST_API_TOKEN).
 *  2. Vercel Blob via its REST API (BLOB_READ_WRITE_TOKEN) — write returns
 *     a public URL that is kept in module memory for later reads; a cold
 *     start loses the URL, so Blob is a best-effort tier, not the primary.
 *  3. In-memory last-known-good (warm serverless instance only).
 * When both live sources fail, the last-known-good payload is served with
 * stale: true + cachedAt. No new npm dependencies — global fetch only.
 */

export type LiquidationSide = "long" | "short";

export interface LiquidationEvent {
  /** "OKX" | "Binance" */
  venue: string;
  asset: string;
  /** Which side got liquidated: a long liquidation sells, a short covers. */
  side: LiquidationSide;
  amountUsd: number;
  price: number;
  /** Epoch milliseconds. */
  time: number;
  /** "okx" | "binance" */
  source: string;
}

export interface SourceStatus {
  ok: boolean;
  count: number;
  error?: string;
}

export interface LiquidationsResult {
  liquidations: LiquidationEvent[];
  /** "okx" | "binance" | "okx+binance" | "cache:<origin>" | "none" */
  source: string;
  /** True when served from cache because both live sources failed. */
  stale: boolean;
  /** ISO timestamp of the cached payload, null when nothing was cached. */
  cachedAt: string | null;
  counts: {
    total: number;
    byVenue: Record<string, number>;
    byAsset: Record<string, number>;
  };
  sources: { okx: SourceStatus; binance: SourceStatus };
  /** Which cache tier served / stored the payload. */
  cache: "kv" | "blob" | "memory" | "none";
  note: string;
}

export const LIQUIDATION_ASSETS = ["SOL", "BTC", "ETH"] as const;

/**
 * OKX USDT-margined SWAP contract values (ctVal) — `sz` in the
 * liquidation-orders response is a CONTRACT count, not base units.
 * Verified against OKX public instrument data (8 Dec 2026):
 * BTC-USDT-SWAP 0.01 BTC/contract, ETH-USDT-SWAP 0.1 ETH/contract,
 * SOL-USDT-SWAP 1 SOL/contract. Without this multiplier BTC notional
 * reads 100x too high (100 contracts = 1 BTC, not 100 BTC) and ETH 10x.
 * Binance force orders quote executedQty in BASE units, so no multiplier
 * applies there — only normalizeOkx uses this map.
 */
export const OKX_CT_VAL: Record<string, number> = {
  BTC: 0.01,
  ETH: 0.1,
  SOL: 1,
};

const OKX_BASE = "https://www.okx.com/api/v5/public/liquidation-orders";
const BINANCE_BASE = "https://fapi.binance.com/fapi/v1/allForceOrders";
const CACHE_KEY = "strikepulse:liquidations";
const CACHE_TTL_SECONDS = 3600;
const MAX_ITEMS = 50;
const FETCH_TIMEOUT_MS = 8000;

const DISCLAIMER =
  "Mainnet read-only reference — StrikePulse demo runs on devnet; these are " +
  "real CEX perps liquidations for SOL / BTC / ETH, not StrikePulse trades.";

type FetchImpl = typeof fetch;

interface CachedPayload {
  savedAt: number;
  liquidations: LiquidationEvent[];
  source: string;
}

let memoryCache: CachedPayload | null = null;
let blobUrl: string | null = null;

/** Test helper: drop the in-memory tier (KV / Blob tiers are untouched). */
export function clearLiquidationMemoryCache(): void {
  memoryCache = null;
  blobUrl = null;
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
      "User-Agent": "StrikePulse/1.0 liquidations-feed",
    },
    // cache: "no-store" — without it Next.js 14 can serve the OKX/Binance
    // response from the Data Cache and the feed freezes for hours while
    // reporting stale: false. Same guard as venues.ts.
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as unknown;
}

/**
 * Normalize one OKX liquidation-orders response for a single underlying
 * (e.g. SOL-USDT). `sz` is a CONTRACT count: notional is
 * sz * bkPx * ctVal (see OKX_CT_VAL), NOT sz * bkPx.
 * Real shape (verified 8 Dec 2026):
 * {"code":"0","data":[{"uly":"SOL-USDT","details":[{"bkPx":"59.1",
 * "posSide":"long","side":"sell","sz":"13.34","ts":"1796679926054"}]}]}
 */
export function normalizeOkx(payload: unknown, asset: string): LiquidationEvent[] {
  if (!isRecord(payload) || payload.code !== "0" || !Array.isArray(payload.data)) return [];
  const out: LiquidationEvent[] = [];
  for (const group of payload.data) {
    if (!isRecord(group) || !Array.isArray(group.details)) continue;
    for (const d of group.details) {
      if (!isRecord(d)) continue;
      const price = toFiniteNumber(d.bkPx);
      const size = toFiniteNumber(d.sz);
      const time = toFiniteNumber(d.ts);
      if (price === null || price <= 0 || size === null || size <= 0) continue;
      if (time === null || time <= 0) continue;
      const posSide = typeof d.posSide === "string" ? d.posSide : "";
      const side: LiquidationSide =
        posSide === "long" || posSide === "short"
          ? posSide
          : d.side === "sell"
            ? "long"
            : "short";
      out.push({
        venue: "OKX",
        asset,
        side,
        amountUsd: size * price * (OKX_CT_VAL[asset] ?? 1),
        price,
        time,
        source: "okx",
      });
    }
  }
  return out;
}

/**
 * Normalize one Binance allForceOrders response. Real shape:
 * [{"symbol":"SOLUSDT","side":"SELL","executedQty":"2.5",
 * "averagePrice":"60.00","price":"60.10","time":1796680000000}]
 * A SELL force order closes a long (long liquidated); BUY closes a short.
 */
export function normalizeBinance(payload: unknown): LiquidationEvent[] {
  if (!Array.isArray(payload)) return [];
  const out: LiquidationEvent[] = [];
  for (const d of payload) {
    if (!isRecord(d)) continue;
    const symbol = typeof d.symbol === "string" ? d.symbol : "";
    if (!symbol.endsWith("USDT")) continue;
    const asset = symbol.slice(0, -4);
    if (!LIQUIDATION_ASSETS.includes(asset as (typeof LIQUIDATION_ASSETS)[number])) continue;
    const price = toFiniteNumber(d.averagePrice) ?? toFiniteNumber(d.price);
    const qty = toFiniteNumber(d.executedQty) ?? toFiniteNumber(d.origQty);
    const time = toFiniteNumber(d.time);
    if (price === null || price <= 0 || qty === null || qty <= 0) continue;
    if (time === null || time <= 0) continue;
    out.push({
      venue: "Binance",
      asset,
      side: d.side === "BUY" ? "short" : "long",
      amountUsd: qty * price,
      price,
      time,
      source: "binance",
    });
  }
  return out;
}

/** Newest first, deduped on venue+asset+side+price+time, capped. */
export function mergeLiquidations(events: LiquidationEvent[]): LiquidationEvent[] {
  const seen = new Set<string>();
  const deduped = events.filter((e) => {
    const key = `${e.venue}|${e.asset}|${e.side}|${e.price}|${e.time}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  deduped.sort((a, b) => b.time - a.time);
  return deduped.slice(0, MAX_ITEMS);
}

async function fetchOkx(fetchImpl: FetchImpl): Promise<{ events: LiquidationEvent[]; status: SourceStatus }> {
  try {
    const results = await Promise.all(
      LIQUIDATION_ASSETS.map(async (asset) => {
        const url = `${OKX_BASE}?instType=SWAP&uly=${asset}-USDT&state=filled&limit=10`;
        return normalizeOkx(await fetchJson(fetchImpl, url), asset);
      }),
    );
    const events = results.flat();
    return { events, status: { ok: true, count: events.length } };
  } catch (e) {
    return { events: [], status: { ok: false, count: 0, error: e instanceof Error ? e.message : String(e) } };
  }
}

async function fetchBinance(fetchImpl: FetchImpl): Promise<{ events: LiquidationEvent[]; status: SourceStatus }> {
  try {
    const results = await Promise.all(
      LIQUIDATION_ASSETS.map(async (asset) => {
        const url = `${BINANCE_BASE}?symbol=${asset}USDT&limit=10`;
        return normalizeBinance(await fetchJson(fetchImpl, url));
      }),
    );
    const events = results.flat();
    return { events, status: { ok: true, count: events.length } };
  } catch (e) {
    return { events: [], status: { ok: false, count: 0, error: e instanceof Error ? e.message : String(e) } };
  }
}

/* ---------------- persistent cache: KV -> Blob -> memory ---------------- */

async function kvRead(fetchImpl: FetchImpl): Promise<CachedPayload | null> {
  const url = process.env.KV_REST_API_URL;
  const token = process.env.KV_REST_API_TOKEN;
  if (!url || !token) return null;
  const res = await fetchImpl(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(["GET", CACHE_KEY]),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`KV read HTTP ${res.status}`);
  const body = (await res.json()) as unknown;
  if (!isRecord(body) || typeof body.result !== "string") return null;
  return JSON.parse(body.result) as CachedPayload;
}

async function kvWrite(fetchImpl: FetchImpl, payload: CachedPayload): Promise<boolean> {
  const url = process.env.KV_REST_API_URL;
  const token = process.env.KV_REST_API_TOKEN;
  if (!url || !token) return false;
  const res = await fetchImpl(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(["SET", CACHE_KEY, JSON.stringify(payload), "EX", String(CACHE_TTL_SECONDS)]),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`KV write HTTP ${res.status}`);
  return true;
}

async function blobRead(fetchImpl: FetchImpl): Promise<CachedPayload | null> {
  if (!process.env.BLOB_READ_WRITE_TOKEN || !blobUrl) return null;
  const res = await fetchImpl(blobUrl, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`Blob read HTTP ${res.status}`);
  return (await res.json()) as CachedPayload;
}

async function blobWrite(fetchImpl: FetchImpl, payload: CachedPayload): Promise<boolean> {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) return false;
  const res = await fetchImpl("https://blob.vercel-storage.com/strikepulse-liquidations.json", {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "x-api-version": "7",
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Blob write HTTP ${res.status}`);
  const body = (await res.json()) as unknown;
  if (isRecord(body) && typeof body.url === "string") blobUrl = body.url;
  return true;
}

async function readCache(
  fetchImpl: FetchImpl,
): Promise<{ payload: CachedPayload; tier: "kv" | "blob" | "memory" } | null> {
  try {
    const fromKv = await kvRead(fetchImpl);
    if (fromKv) return { payload: fromKv, tier: "kv" };
  } catch {
    // Fall through to the next tier.
  }
  try {
    const fromBlob = await blobRead(fetchImpl);
    if (fromBlob) return { payload: fromBlob, tier: "blob" };
  } catch {
    // Fall through to the next tier.
  }
  if (memoryCache) return { payload: memoryCache, tier: "memory" };
  return null;
}

async function writeCache(
  fetchImpl: FetchImpl,
  payload: CachedPayload,
): Promise<"kv" | "blob" | "memory" | "none"> {
  try {
    if (await kvWrite(fetchImpl, payload)) return "kv";
  } catch {
    // Fall through to the next tier.
  }
  try {
    if (await blobWrite(fetchImpl, payload)) return "blob";
  } catch {
    // Fall through to the next tier.
  }
  memoryCache = payload;
  return "memory";
}

/* ------------------------------ entry point ------------------------------ */

function buildCounts(events: LiquidationEvent[]): LiquidationsResult["counts"] {
  const byVenue: Record<string, number> = {};
  const byAsset: Record<string, number> = {};
  for (const e of events) {
    byVenue[e.venue] = (byVenue[e.venue] ?? 0) + 1;
    byAsset[e.asset] = (byAsset[e.asset] ?? 0) + 1;
  }
  return { total: events.length, byVenue, byAsset };
}

/**
 * Fetch the liquidations feed: OKX first, Binance as second source, merged
 * newest-first. On total live failure, serve the last-known-good payload
 * from KV / Blob / memory with stale: true. Never fabricates events.
 */
export async function getLiquidations(opts?: {
  fetchImpl?: FetchImpl;
}): Promise<LiquidationsResult> {
  const fetchImpl: FetchImpl = opts?.fetchImpl ?? fetch;
  const [okx, binance] = await Promise.all([fetchOkx(fetchImpl), fetchBinance(fetchImpl)]);
  const live = mergeLiquidations([...okx.events, ...binance.events]);
  const sourceLabel = okx.status.ok && binance.status.ok
    ? "okx+binance"
    : okx.status.ok
      ? "okx"
      : binance.status.ok
        ? "binance"
        : "none";

  if (live.length > 0) {
    const payload: CachedPayload = { savedAt: Date.now(), liquidations: live, source: sourceLabel };
    const tier = await writeCache(fetchImpl, payload);
    return {
      liquidations: live,
      source: sourceLabel,
      stale: false,
      cachedAt: new Date(payload.savedAt).toISOString(),
      counts: buildCounts(live),
      sources: { okx: okx.status, binance: binance.status },
      cache: tier,
      note: DISCLAIMER,
    };
  }

  const cached = await readCache(fetchImpl);
  if (cached) {
    return {
      liquidations: cached.payload.liquidations,
      source: `cache:${cached.payload.source}`,
      stale: true,
      cachedAt: new Date(cached.payload.savedAt).toISOString(),
      counts: buildCounts(cached.payload.liquidations),
      sources: { okx: okx.status, binance: binance.status },
      cache: cached.tier,
      note: `${DISCLAIMER} Both live sources failed; serving last-known-good cache.`,
    };
  }

  return {
    liquidations: [],
    source: "none",
    stale: false,
    cachedAt: null,
    counts: { total: 0, byVenue: {}, byAsset: {} },
    sources: { okx: okx.status, binance: binance.status },
    cache: "none",
    note:
      `${DISCLAIMER} Both live sources failed and no cached payload exists yet. ` +
      "No events are shown rather than fabricated ones.",
  };
}
