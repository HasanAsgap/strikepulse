/**
 * Tests for venues.ts — Jupiter v3 normalization, venue spread math,
 * and the mocked-fetch / mocked-RPC paths (no live network, no SOL).
 *
 * The pinned vectors matter most: Jupiter v3 is the LIVE endpoint
 * (price.jup.ag/v6 is dead — empty reply, verified 8 Dec 2026 — and the
 * v2 lite endpoint 404s), so the normalizer must accept the v3 flat map
 * `{ mint: { usdPrice, blockId, ... } }` and the legacy v2 `{ data: ... }`
 * wrapper, and must NEVER throw on an unpriced mint — it returns a stale
 * record instead, so one dead mint cannot kill /api/venues.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Connection } from "@solana/web3.js";
import {
  PYTH_FEEDS,
  PYTH_RECEIVER_PROGRAM,
  decodePriceUpdateV2,
  readOnChainPrice,
} from "../src/lib/pyth";
import {
  COINGECKO_IDS,
  COINGECKO_PRICE_URL,
  JUPITER_MINTS,
  JUPITER_PRICE_URL,
  PHOENIX_STATUS,
  fetchCoinGeckoPrices,
  fetchJupiterPrices,
  fetchSecondVenuePrices,
  normalizeCoinGeckoPrice,
  normalizeJupiterPrice,
  priceSpreadPct,
} from "../src/lib/venues";

const SOL_MINT = "So11111111111111111111111111111111111111112";
const BTC_MINT = "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh";
const FETCHED_AT = new Date("2026-12-08T05:09:07.000Z");

function jupiterV3Body(): Record<string, unknown> {
  return {
    [SOL_MINT]: {
      createdAt: "2024-06-05T08:55:25.527Z",
      liquidity: 705389393.4981177,
      usdPrice: 59.324260708862965,
      blockId: 478750223,
      decimals: 9,
      priceChange24h: -3.2440379135971322,
    },
    [BTC_MINT]: {
      createdAt: "2024-06-07T10:45:14.408Z",
      liquidity: 23511512.92909719,
      usdPrice: 47807.20618548321,
      blockId: 478750235,
      decimals: 8,
      priceChange24h: 3.14877937011748,
    },
    // ETH: no wrapped-ETH mint returns a v3 price (verified live 8 Dec 2026).
  };
}

describe("JUPITER_MINTS / endpoint", () => {
  it("points at the live lite-api v3 endpoint, not the dead v6 one", () => {
    assert.equal(JUPITER_PRICE_URL, "https://lite-api.jup.ag/price/v3");
    assert.equal(JUPITER_MINTS.SOL, SOL_MINT);
    assert.equal(JUPITER_MINTS.BTC, BTC_MINT);
    // ETH intentionally unconfigured — no wrapped-ETH mint is priced by v3.
    assert.equal(JUPITER_MINTS.ETH, undefined);
  });

  it("reports Phoenix as unavailable with a reason, never faked", () => {
    assert.match(PHOENIX_STATUS, /unavailable/);
    assert.match(PHOENIX_STATUS, /no free public REST price endpoint/);
  });
});

describe("normalizeJupiterPrice", () => {
  it("normalizes a v3 flat-map entry (live shape, 8 Dec 2026)", () => {
    const v = normalizeJupiterPrice("SOL", SOL_MINT, jupiterV3Body(), FETCHED_AT);
    assert.equal(v.venue, "jupiter");
    assert.equal(v.asset, "SOL");
    assert.equal(v.price, 59.324260708862965);
    assert.equal(v.network, "mainnet");
    assert.equal(v.blockId, 478750223);
    assert.equal(v.priceChange24h, -3.2440379135971322);
    assert.equal(v.stale, false);
    assert.equal(v.time, "2026-12-08T05:09:07.000Z");
  });

  it("also accepts the legacy v2 { data: {...} } wrapper", () => {
    const v = normalizeJupiterPrice("BTC", BTC_MINT, { data: jupiterV3Body() }, FETCHED_AT);
    assert.equal(v.price, 47807.20618548321);
    assert.equal(v.stale, false);
  });

  it("returns a stale record (never throws) for an unpriced mint", () => {
    const v = normalizeJupiterPrice("ETH", "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963zX", jupiterV3Body(), FETCHED_AT);
    assert.equal(v.price, null);
    assert.equal(v.stale, true);
    assert.match(v.error ?? "", /no Jupiter v3 price/);
  });

  it("returns a stale record for an empty / malformed body", () => {
    for (const bad of [null, undefined, "nope", 42, {}]) {
      const v = normalizeJupiterPrice("SOL", SOL_MINT, bad, FETCHED_AT);
      assert.equal(v.price, null);
      assert.equal(v.stale, true);
    }
  });
});

describe("priceSpreadPct", () => {
  it("computes (b - a) / a * 100", () => {
    const s = priceSpreadPct(100, 101);
    assert.ok(s !== null && Math.abs(s - 1) < 1e-12);
    const neg = priceSpreadPct(59.324260708862965, 59.0);
    assert.ok(neg !== null && neg < 0);
  });

  it("returns null on null / zero / non-finite input", () => {
    assert.equal(priceSpreadPct(null, 100), null);
    assert.equal(priceSpreadPct(100, null), null);
    assert.equal(priceSpreadPct(0, 100), null);
    assert.equal(priceSpreadPct(NaN, 100), null);
  });
});

describe("fetchJupiterPrices (mocked fetch)", () => {
  function mockFetch(body: unknown, ok = true): (url: string) => Promise<Response> {
    return async (url: string) => {
      // One batched request, comma-joined mints.
      assert.match(url, /^https:\/\/lite-api\.jup\.ag\/price\/v3\?ids=/);
      assert.match(url, /So11111111111111111111111111111111111111112/);
      return { ok, status: ok ? 200 : 500, json: async () => body } as Response;
    };
  }

  it("prices SOL+BTC from one call and marks unconfigured ETH stale", async () => {
    const out = await fetchJupiterPrices(["SOL", "BTC", "ETH"], mockFetch(jupiterV3Body()), FETCHED_AT);
    assert.equal(out.length, 3);
    assert.equal(out[0].price, 59.324260708862965);
    assert.equal(out[0].stale, false);
    assert.equal(out[1].price, 47807.20618548321);
    assert.equal(out[2].asset, "ETH");
    assert.equal(out[2].price, null);
    assert.equal(out[2].stale, true);
  });

  it("never throws when the request fails — every asset goes stale", async () => {
    const throwing = async (): Promise<Response> => {
      throw new Error("boom");
    };
    const out = await fetchJupiterPrices(["SOL", "BTC"], throwing, FETCHED_AT);
    assert.equal(out.length, 2);
    assert.ok(out.every((v) => v.stale && v.price === null));
    assert.match(out[0].error ?? "", /boom/);
  });

  it("never throws on a non-200 response", async () => {
    const out = await fetchJupiterPrices(["SOL"], mockFetch({}, false), FETCHED_AT);
    assert.equal(out[0].stale, true);
    assert.match(out[0].error ?? "", /HTTP 500/);
  });
});

describe("fetchSecondVenuePrices — CoinGecko fallback for ETH (mocked fetch)", () => {
  function routeFetch(jupiterBody: unknown, cgBody: unknown): (url: string) => Promise<Response> {
    return async (url: string) => {
      if (url.startsWith("https://lite-api.jup.ag/price/v3")) {
        return { ok: true, status: 200, json: async () => jupiterBody } as Response;
      }
      if (url.startsWith(COINGECKO_PRICE_URL)) {
        assert.match(url, /ids=ethereum/);
        assert.match(url, /vs_currencies=usd/);
        return { ok: true, status: 200, json: async () => cgBody } as Response;
      }
      throw new Error(`unexpected url ${url}`);
    };
  }

  function cgBody(): Record<string, unknown> {
    // Live shape, 8 Dec 2026 06:10 WIB: {"ethereum":{"usd":1453.35},...}.
    return { ethereum: { usd: 1453.35 } };
  }

  it("prices ETH from CoinGecko while SOL/BTC stay on Jupiter", async () => {
    const out = await fetchSecondVenuePrices(
      ["SOL", "BTC", "ETH"],
      routeFetch(jupiterV3Body(), cgBody()),
      FETCHED_AT,
    );
    assert.equal(out.length, 3);
    assert.equal(out[0].venue, "jupiter");
    assert.equal(out[0].price, 59.324260708862965);
    assert.equal(out[1].venue, "jupiter");
    assert.equal(out[1].price, 47807.20618548321);
    assert.equal(out[2].asset, "ETH");
    assert.equal(out[2].venue, "coingecko");
    assert.equal(out[2].price, 1453.35);
    assert.equal(out[2].stale, false);
    assert.match(out[2].source, /coingecko/);
    // The ETH spread is now computable (was null while ETH had no 2nd venue).
    assert.ok(priceSpreadPct(1452.55, 1453.35) !== null);
  });

  it("keeps ETH stale (never throws, never mislabels) when CoinGecko fails", async () => {
    const failing = async (url: string): Promise<Response> => {
      if (url.startsWith("https://lite-api.jup.ag/price/v3")) {
        return { ok: true, status: 200, json: async () => jupiterV3Body() } as Response;
      }
      throw new Error("coingecko down");
    };
    const out = await fetchSecondVenuePrices(["SOL", "ETH"], failing, FETCHED_AT);
    assert.equal(out[0].stale, false);
    assert.equal(out[1].asset, "ETH");
    assert.equal(out[1].price, null);
    assert.equal(out[1].stale, true);
    assert.equal(out[1].venue, "coingecko");
    assert.match(out[1].error ?? "", /coingecko down/);
  });

  it("normalizes a CoinGecko entry and refuses a bad body without throwing", () => {
    const v = normalizeCoinGeckoPrice("ETH", "ethereum", cgBody(), FETCHED_AT);
    assert.equal(v.venue, "coingecko");
    assert.equal(v.price, 1453.35);
    assert.equal(v.stale, false);
    for (const bad of [null, undefined, "nope", 42, {}, { ethereum: {} }]) {
      const s = normalizeCoinGeckoPrice("ETH", "ethereum", bad, FETCHED_AT);
      assert.equal(s.price, null);
      assert.equal(s.stale, true);
    }
    assert.equal(COINGECKO_IDS.ETH, "ethereum");
    assert.equal(COINGECKO_IDS.SOL, undefined);
    assert.equal(COINGECKO_IDS.BTC, undefined);
  });

  it("fetchCoinGeckoPrices never throws on a non-200 response", async () => {
    const bad = async (): Promise<Response> =>
      ({ ok: false, status: 429, json: async () => ({}) }) as Response;
    const out = await fetchCoinGeckoPrices(["ETH"], bad, FETCHED_AT);
    assert.equal(out[0].stale, true);
    assert.match(out[0].error ?? "", /HTTP 429/);
  });
});

describe("readOnChainPrice with a mocked connection (oracle route input)", () => {
  function craftPriceUpdateV2(): Buffer {
    const buf = Buffer.alloc(134);
    Buffer.from("22f123639d7ef4cd", "hex").copy(buf, 0);
    buf[40] = 1; // Full verification
    Buffer.from(PYTH_FEEDS.SOL, "hex").copy(buf, 41);
    buf.writeBigInt64LE(7_121_000_000n, 73); // 71.21 @ expo -8
    buf.writeBigUInt64LE(5_000_000n, 81); // conf 0.05
    buf.writeInt32LE(-8, 89);
    buf.writeBigInt64LE(1_796_342_400n, 93);
    return buf;
  }

  it("decodes the mocked PriceUpdateV2 into a proof with account + slot", async () => {
    const buf = craftPriceUpdateV2();
    // Sanity: the same buffer decodes standalone.
    const decoded = decodePriceUpdateV2(buf);
    assert.equal(decoded.price, 7_121_000_000n);
    const mock = {
      getAccountInfo: async () => ({ data: buf, owner: PYTH_RECEIVER_PROGRAM }),
      getSlot: async () => 424242,
    } as unknown as Connection;
    const proof = await readOnChainPrice("SOL", mock);
    assert.equal(proof.source, "onchain-push");
    assert.equal(proof.asset, "SOL");
    // 7_121_000_000 * 10^-8 is 71.21000000000001 in binary floating point,
    // not exactly 71.21 — compare with tolerance, like any float price.
    assert.ok(Math.abs(proof.price - 71.21) < 1e-9, `price ${proof.price} ≈ 71.21`);
    assert.equal(proof.conf, 0.05);
    assert.equal(proof.publishTime, 1_796_342_400);
    assert.equal(proof.account, "7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE");
    assert.equal(proof.slot, 424242);
  });
});
