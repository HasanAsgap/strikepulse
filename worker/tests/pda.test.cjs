/**
 * Tests for worker/pda.cjs — PDA authority integration (fix ronde 4).
 * Pure-function tests only (no network, no keypair): derivations are
 * checked against the live devnet proof values (market 900001), and the
 * VAA extraction is checked against a real Hermes v2 response shape.
 */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  PDA_AUTHORITY,
  PDA_CONFIG,
  PDA_PROGRAM_ID,
  PDA_ALLOWED_FEEDS,
  PDA_RESOLVE_WINDOW_SECS,
  deriveMarketPdas,
  isPdaAuthority,
  randomMarketId,
  priceToSide,
  isInResolveWindow,
  extractVaaFromHermes,
  decodePriceUpdateV2,
  decodeMarketAccount,
  decodeMarketConfig,
} = require("../pda.cjs");

const BUILDER = "HJKWCM9SNnLrz6WDAt5YZfqpR5ZKFQbdSDCUMuFDJyvW";
const SOL_FEED = "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";
const BTC_FEED = "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43";
const ETH_FEED = "ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace";
const JUP_FEED = "0a0408d619e9380abad35060f9192039ed5042fa6f82301d0e48bb52be830996";

describe("PDA constants — match the live devnet deployment", () => {
  it("authority and config PDAs are the deployed ones", () => {
    assert.equal(PDA_AUTHORITY.toBase58(), "Dra4HNucn8ZzpTWM3M4Exanrqd9m5kVayjUkFJLEh8Hm");
    assert.equal(PDA_CONFIG.toBase58(), "B55VAHEpYNojPBZ8GSiCyL4WeedffrPofzB2NS5zGynn");
    assert.equal(PDA_PROGRAM_ID.toBase58(), "AnZbjPsfLPwvpecNyPq38PanDQ2VUBxpdxA4XPMZG4Wh");
  });

  it("allowlist is SOL/BTC/ETH only — JUP is rejected", () => {
    assert.equal(PDA_ALLOWED_FEEDS.has(SOL_FEED), true);
    assert.equal(PDA_ALLOWED_FEEDS.has(BTC_FEED), true);
    assert.equal(PDA_ALLOWED_FEEDS.has(ETH_FEED), true);
    assert.equal(PDA_ALLOWED_FEEDS.has(JUP_FEED), false);
  });
});

describe("deriveMarketPdas — golden values from the devnet proof", () => {
  it("market 900001 derives the exact proof market address", () => {
    const p = deriveMarketPdas(900001);
    assert.equal(p.market.toBase58(), "EqsZv5sKPo3B19voCN3hBi4d7MYpPqAwivbu6G5HL5bB");
    assert.equal(p.authority.toBase58(), PDA_AUTHORITY.toBase58());
    assert.equal(p.config.toBase58(), PDA_CONFIG.toBase58());
  });

  it("different market ids derive different PDAs", () => {
    const a = deriveMarketPdas(1);
    const b = deriveMarketPdas(2);
    assert.notEqual(a.market.toBase58(), b.market.toBase58());
    assert.notEqual(a.marketConfig.toBase58(), b.marketConfig.toBase58());
    assert.equal(a.authority.toBase58(), b.authority.toBase58());
  });
});

describe("isPdaAuthority — the safety boundary", () => {
  it("PDA is PDA-owned, builder is not", () => {
    assert.equal(isPdaAuthority(PDA_AUTHORITY.toBase58()), true);
    assert.equal(isPdaAuthority(BUILDER), false);
  });
});

describe("randomMarketId", () => {
  it("is a 48-bit integer and varies", () => {
    const ids = new Set(Array.from({ length: 20 }, () => randomMarketId()));
    assert.equal(ids.size, 20);
    for (const id of ids) {
      assert.equal(Number.isInteger(id), true);
      assert.ok(id >= 0 && id < 2 ** 48);
    }
  });
});

describe("priceToSide / isInResolveWindow", () => {
  it("price above strike is yes, at-or-below is no", () => {
    assert.equal(priceToSide(61.72, 62), "no");
    assert.equal(priceToSide(62.01, 62), "yes");
    assert.equal(priceToSide(62, 62), "no");
  });

  it("window is [endTs, endTs+120s] inclusive", () => {
    const endTs = 1796342400;
    assert.equal(isInResolveWindow(endTs, endTs), true);
    assert.equal(isInResolveWindow(endTs + 120, endTs), true);
    assert.equal(isInResolveWindow(endTs + 121, endTs), false);
    assert.equal(isInResolveWindow(endTs - 1, endTs), false);
    assert.equal(PDA_RESOLVE_WINDOW_SECS, 120);
  });
});

describe("extractVaaFromHermes — the VAA bug fix", () => {
  it("reads binary.data[0]", () => {
    const body = {
      binary: { data: ["QUJDREVGR0g="], encoding: "base64" },
      parsed: [{ price: { price: "6172000000", expo: -8, publish_time: 1796342400, conf: "100000" } }],
    };
    assert.equal(extractVaaFromHermes(body), "QUJDREVGR0g=");
  });

  it("throws on the OLD buggy shape (parsed[0].vaa only, no binary)", () => {
    const body = {
      parsed: [{ vaa: "QUJDREVGR0g=", price: { price: "1", expo: -8, publish_time: 1, conf: "0" } }],
    };
    assert.throws(() => extractVaaFromHermes(body), /no VAA in binary\.data\[0\]/);
  });

  it("throws when binary.data is empty", () => {
    assert.throws(() => extractVaaFromHermes({ binary: { data: [] } }), /no VAA/);
    assert.throws(() => extractVaaFromHermes({}), /no VAA/);
  });
});

describe("decodePriceUpdateV2", () => {
  it("decodes a synthetic PriceUpdateV2 account", () => {
    const buf = Buffer.alloc(101);
    Buffer.from("22f123639d7ef4cd", "hex").copy(buf, 0);
    buf[40] = 1; // Full
    Buffer.from(SOL_FEED, "hex").copy(buf, 41);
    buf.writeBigInt64LE(6172000000n, 73);
    buf.writeBigUInt64LE(100000n, 81);
    buf.writeInt32LE(-8, 89);
    buf.writeBigInt64LE(1796342400n, 93);
    const d = decodePriceUpdateV2(buf);
    assert.equal(d.feedId, SOL_FEED);
    assert.equal(d.price, 6172000000n);
    assert.equal(d.expo, -8);
    assert.equal(d.publishTime, 1796342400n);
  });

  it("rejects a partly-verified update and a wrong discriminator", () => {
    const buf = Buffer.alloc(101);
    Buffer.from("22f123639d7ef4cd", "hex").copy(buf, 0);
    buf[40] = 0;
    assert.throws(() => decodePriceUpdateV2(buf), /partly verified/);
    buf[40] = 1;
    buf[0] = 0;
    assert.throws(() => decodePriceUpdateV2(buf), /not a PriceUpdateV2/);
  });
});

describe("decodeMarketAccount / decodeMarketConfig", () => {
  it("decodes a synthetic pm-AMM market account", () => {
    const buf = Buffer.alloc(315);
    const { PublicKey } = require("@solana/web3.js");
    new PublicKey(PDA_AUTHORITY).toBuffer().copy(buf, 8);
    buf.writeBigInt64LE(1796342400n, 184);
    buf[312] = 1;
    buf[313] = 2;
    const m = decodeMarketAccount(buf);
    assert.equal(m.authority, PDA_AUTHORITY.toBase58());
    assert.equal(m.endTs, 1796342400);
    assert.equal(m.resolved, 1);
    assert.equal(m.winningSide, 2);
  });

  it("decodes a synthetic MarketConfig account", () => {
    const buf = Buffer.alloc(101);
    const { PublicKey } = require("@solana/web3.js");
    new PublicKey("EqsZv5sKPo3B19voCN3hBi4d7MYpPqAwivbu6G5HL5bB").toBuffer().copy(buf, 8);
    buf.writeBigUInt64LE(900001n, 40);
    Buffer.from(SOL_FEED, "hex").copy(buf, 48);
    buf.writeBigInt64LE(6200000000n, 80);
    buf.writeInt32LE(-8, 88);
    buf.writeBigInt64LE(1796342400n, 92);
    const c = decodeMarketConfig(buf);
    assert.equal(c.market, "EqsZv5sKPo3B19voCN3hBi4d7MYpPqAwivbu6G5HL5bB");
    assert.equal(c.marketId, 900001);
    assert.equal(c.feedId, SOL_FEED);
    assert.equal(c.strikePrice, 6200000000n);
    assert.equal(c.strikeExponent, -8);
    assert.equal(c.endTs, 1796342400);
  });
});
