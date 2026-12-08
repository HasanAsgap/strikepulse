/**
 * Tests for liquidations.ts — normalization, source-2 fallback, and
 * last-known-good cache serving. Uses only stubbed fetch calls (no network,
 * no API keys) and the real payload shapes verified live 8 Dec 2026.
 */
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  clearLiquidationMemoryCache,
  getLiquidations,
  mergeLiquidations,
  normalizeBinance,
  normalizeOkx,
  type LiquidationEvent,
} from "../src/lib/liquidations";

// Cache tiers must stay in-memory for these tests (no KV / Blob env).
delete process.env.KV_REST_API_URL;
delete process.env.KV_REST_API_TOKEN;
delete process.env.BLOB_READ_WRITE_TOKEN;

beforeEach(() => {
  clearLiquidationMemoryCache();
});

function stubResponse(payload: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => payload,
  } as unknown as Response;
}

function stubFetch(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
): typeof fetch {
  return (async (input: unknown, init?: RequestInit) => handler(String(input), init)) as unknown as typeof fetch;
}

const OKX_SOL = {
  code: "0",
  msg: "",
  data: [
    {
      uly: "SOL-USDT",
      details: [
        { bkLoss: "0", bkPx: "59.1", posSide: "long", side: "sell", sz: "13.34", ts: "1796679926054" },
        { bkLoss: "0", bkPx: "59.1", posSide: "short", side: "buy", sz: "5.93", ts: "1796679926052" },
      ],
    },
  ],
};

const BINANCE_SOL = [
  {
    symbol: "SOLUSDT",
    side: "SELL",
    executedQty: "2.5",
    averagePrice: "60.00",
    price: "60.10",
    time: 1796680000000,
  },
  {
    symbol: "SOLUSDT",
    side: "BUY",
    executedQty: "1.0",
    averagePrice: "61.00",
    price: "61.00",
    time: 1796680001000,
  },
];

function okxStubFor(asset: string): unknown {
  if (asset === "SOL") return OKX_SOL;
  return { code: "0", msg: "", data: [{ uly: `${asset}-USDT`, details: [] }] };
}

describe("normalizeOkx", () => {
  it("maps the real OKX shape: long liq sells, short liq buys, usd = sz * bkPx", () => {
    const events = normalizeOkx(OKX_SOL, "SOL");
    assert.equal(events.length, 2);
    const [longLiq, shortLiq] = events;
    assert.equal(longLiq.venue, "OKX");
    assert.equal(longLiq.asset, "SOL");
    assert.equal(longLiq.side, "long");
    assert.equal(longLiq.price, 59.1);
    assert.equal(longLiq.time, 1796679926054);
    assert.equal(longLiq.source, "okx");
    assert.ok(Math.abs(longLiq.amountUsd - 13.34 * 59.1) < 0.01);
    assert.equal(shortLiq.side, "short");
    assert.ok(Math.abs(shortLiq.amountUsd - 5.93 * 59.1) < 0.01);
  });

  it("applies OKX ctVal: 100 BTC contracts @ $55,465 is 1 BTC = ~$55,465, not $5,546,500", () => {
    const events = normalizeOkx(
      {
        code: "0",
        data: [
          {
            uly: "BTC-USDT",
            details: [{ bkPx: "55465", posSide: "long", side: "sell", sz: "100", ts: "1796680000000" }],
          },
        ],
      },
      "BTC",
    );
    assert.equal(events.length, 1);
    // 100 contracts * 0.01 BTC/contract * $55,465 = $55,465.
    assert.ok(Math.abs(events[0].amountUsd - 55465) < 0.01, `got ${events[0].amountUsd}`);
  });

  it("applies OKX ctVal: 10 ETH contracts @ $1,500 is 1 ETH = ~$1,500, not $15,000", () => {
    const events = normalizeOkx(
      {
        code: "0",
        data: [
          {
            uly: "ETH-USDT",
            details: [{ bkPx: "1500", posSide: "short", side: "buy", sz: "10", ts: "1796680000000" }],
          },
        ],
      },
      "ETH",
    );
    assert.equal(events.length, 1);
    // 10 contracts * 0.1 ETH/contract * $1,500 = $1,500.
    assert.ok(Math.abs(events[0].amountUsd - 1500) < 0.01, `got ${events[0].amountUsd}`);
  });

  it("drops malformed rows and non-zero codes instead of fabricating", () => {
    assert.deepEqual(normalizeOkx({ code: "50014", data: [] }, "SOL"), []);
    assert.deepEqual(
      normalizeOkx(
        {
          code: "0",
          data: [
            {
              uly: "SOL-USDT",
              details: [
                { bkPx: "59.1", posSide: "long", side: "sell", sz: "0", ts: "1796679926054" },
                { posSide: "long", side: "sell", sz: "1", ts: "1796679926054" },
                { bkPx: "59.1", posSide: "long", side: "sell", sz: "1", ts: "not-a-time" },
              ],
            },
          ],
        },
        "SOL",
      ),
      [],
    );
  });
});

describe("normalizeBinance", () => {
  it("maps force orders: SELL closes a long, BUY closes a short", () => {
    const events = normalizeBinance(BINANCE_SOL);
    assert.equal(events.length, 2);
    assert.equal(events[0].venue, "Binance");
    assert.equal(events[0].asset, "SOL");
    assert.equal(events[0].side, "long");
    assert.equal(events[0].price, 60);
    assert.equal(events[0].amountUsd, 150);
    assert.equal(events[0].time, 1796680000000);
    assert.equal(events[1].side, "short");
  });

  it("skips non-USDT symbols and malformed rows", () => {
    assert.deepEqual(
      normalizeBinance([
        { symbol: "SOLETH", side: "SELL", executedQty: "1", averagePrice: "1", time: 1 },
        { symbol: "SOLUSDT", side: "SELL", executedQty: "0", averagePrice: "60", time: 1 },
        "garbage",
      ]),
      [],
    );
  });
});

describe("mergeLiquidations", () => {
  it("sorts newest first and dedupes identical prints", () => {
    const a: LiquidationEvent = {
      venue: "OKX",
      asset: "SOL",
      side: "long",
      amountUsd: 100,
      price: 59,
      time: 1000,
      source: "okx",
    };
    const b: LiquidationEvent = { ...a, time: 2000, amountUsd: 200 };
    const merged = mergeLiquidations([a, b, { ...a }]);
    assert.equal(merged.length, 2);
    assert.equal(merged[0].time, 2000);
    assert.equal(merged[1].time, 1000);
  });
});

describe("getLiquidations", () => {
  it("falls back to source 2 (Binance) when source 1 (OKX) fails", async () => {
    const fetchImpl = stubFetch((url) => {
      if (url.includes("okx.com")) throw new Error("OKX down");
      if (url.includes("fapi.binance.com")) return stubResponse(BINANCE_SOL);
      throw new Error(`unexpected url ${url}`);
    });
    const result = await getLiquidations({ fetchImpl });
    assert.equal(result.source, "binance");
    assert.equal(result.stale, false);
    assert.equal(result.liquidations.length, 2);
    assert.equal(result.sources.okx.ok, false);
    assert.equal(result.sources.binance.ok, true);
    assert.equal(result.counts.total, 2);
    assert.equal(result.counts.byVenue.Binance, 2);
  });

  it("serves the cached payload as stale when both live sources fail", async () => {
    const goodFetch = stubFetch((url) => {
      if (url.includes("okx.com")) {
        const m = /uly=([A-Z]+)-USDT/.exec(url);
        return stubResponse(okxStubFor(m ? m[1] : "SOL"));
      }
      if (url.includes("fapi.binance.com")) throw new Error("Binance geo-blocked");
      throw new Error(`unexpected url ${url}`);
    });
    const fresh = await getLiquidations({ fetchImpl: goodFetch });
    assert.equal(fresh.stale, false);
    assert.equal(fresh.source, "okx");
    assert.equal(fresh.cache, "memory");
    assert.equal(fresh.liquidations.length, 2);

    const deadFetch = stubFetch(() => {
      throw new Error("all sources down");
    });
    const stale = await getLiquidations({ fetchImpl: deadFetch });
    assert.equal(stale.stale, true);
    assert.equal(stale.source, "cache:okx");
    assert.ok(stale.cachedAt !== null);
    assert.equal(stale.liquidations.length, 2);
    assert.equal(stale.liquidations[0].venue, "OKX");
    assert.equal(stale.sources.okx.ok, false);
    assert.equal(stale.sources.binance.ok, false);
  });

  it("fetches live sources with cache: no-store so Next.js never serves a frozen feed", async () => {
    const seen: Array<{ url: string; init?: RequestInit }> = [];
    const fetchImpl = stubFetch((url, init) => {
      seen.push({ url, init });
      if (url.includes("okx.com")) {
        const m = /uly=([A-Z]+)-USDT/.exec(url);
        return stubResponse(okxStubFor(m ? m[1] : "SOL"));
      }
      if (url.includes("fapi.binance.com")) return stubResponse(BINANCE_SOL);
      throw new Error(`unexpected url ${url}`);
    });
    const result = await getLiquidations({ fetchImpl });
    assert.equal(result.stale, false);
    const liveCalls = seen.filter(
      (c) => c.url.includes("okx.com") || c.url.includes("fapi.binance.com"),
    );
    assert.ok(liveCalls.length >= 6, `expected >=6 live calls, got ${liveCalls.length}`);
    for (const c of liveCalls) {
      assert.equal(c.init?.cache, "no-store", c.url);
    }
  });

  it("returns an empty list — never fabricated events — when both fail with no cache", async () => {
    const deadFetch = stubFetch(() => {
      throw new Error("all sources down");
    });
    const result = await getLiquidations({ fetchImpl: deadFetch });
    assert.deepEqual(result.liquidations, []);
    assert.equal(result.source, "none");
    assert.equal(result.stale, false);
    assert.equal(result.cachedAt, null);
    assert.equal(result.cache, "none");
  });
});
