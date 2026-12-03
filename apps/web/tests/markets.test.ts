/**
 * Tests for markets.ts — naming, strike rounding, listing filter.
 * A StrikePulse market name encodes everything the resolver and the UI
 * need, so a broken parse here silently drops markets from the UI.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { bn, type MarketAccount } from "@pm-amm/sdk";
import {
  decodeName,
  durationLabel,
  isStrikePulseMarket,
  marketName,
  parseMarketName,
  roundStrike,
  toListedMarket,
  windowStart,
} from "../src/lib/markets";
import { PublicKey } from "@solana/web3.js";

describe("roundStrike", () => {
  it("rounds SOL to whole dollars", () => {
    assert.equal(roundStrike("SOL", 71.4), 71);
    assert.equal(roundStrike("SOL", 71.6), 72);
  });
  it("rounds BTC to hundreds", () => {
    assert.equal(roundStrike("BTC", 67890), 67900);
    assert.equal(roundStrike("BTC", 67840), 67800);
  });
  it("rounds ETH to tens", () => {
    assert.equal(roundStrike("ETH", 3456), 3460);
  });
  it("rounds JUP to cents", () => {
    assert.equal(roundStrike("JUP", 0.223), 0.22);
    assert.equal(roundStrike("JUP", 0.227), 0.23);
  });
});

describe("marketName / parseMarketName", () => {
  it("round-trips name -> parts", () => {
    const name = marketName("SOL", 71, 1_796_342_400);
    assert.equal(name, "SOL > 71.00 @ 2026-12-04T00:00:00Z");
    const parsed = parseMarketName(name);
    assert.deepEqual(parsed, { asset: "SOL", strike: 71, expiryIso: "2026-12-04T00:00:00Z" });
  });

  it("rejects non-StrikePulse names", () => {
    assert.equal(parseMarketName("hello world"), null);
    assert.equal(parseMarketName("SOL > 71.00"), null); // no " @ <expiry>" part
    assert.equal(parseMarketName("SOL>71.00 @ 2026-12-04T00:00:00Z"), null); // no spaces
    assert.equal(parseMarketName("DOGE > 0.20 @ 2026-12-04T00:00:00Z"), null); // unknown asset
    assert.equal(parseMarketName(""), null);
  });
});

describe("decodeName", () => {
  it("strips trailing NUL padding from on-chain byte arrays", () => {
    const bytes = [...Buffer.from("SOL > 71.00 @ X"), 0, 0, 0];
    assert.equal(decodeName(bytes), "SOL > 71.00 @ X");
  });
  it("passes strings through", () => {
    assert.equal(decodeName("SOL > 71.00 @ X"), "SOL > 71.00 @ X");
  });
});

describe("windowStart", () => {
  it("aligns 15-min markets to :00/:15/:30/:45", () => {
    assert.equal(windowStart(1_796_342_400 + 599, 900), 1_796_342_400);
    assert.equal(windowStart(1_796_342_400 + 900, 900), 1_796_342_400 + 900);
  });
});

describe("durationLabel", () => {
  it("labels the three rolling durations", () => {
    assert.equal(durationLabel(900), "15m");
    assert.equal(durationLabel(3600), "1h");
    assert.equal(durationLabel(86400), "24h");
  });
  it("labels arbitrary durations", () => {
    assert.equal(durationLabel(300), "5m");
    assert.equal(durationLabel(7200), "2h");
  });
});

describe("toListedMarket / isStrikePulseMarket", () => {
  const builder = new PublicKey("HJKWCM9SNnLrz6WDAt5YZfqpR5ZKFQbdSDCUMuFDJyvW");
  const other = new PublicKey("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE");
  const i80 = (n: number) => new bn(n).mul(new bn(2).pow(new bn(48)));

  function fakeAccount(authority: PublicKey, name: string): MarketAccount {
    return {
      authority,
      marketId: new bn(7),
      startTs: new bn(1_796_342_400),
      endTs: new bn(1_796_343_300),
      lZero: i80(100),
      reserveYes: i80(50),
      reserveNo: i80(50),
      lastAccrualTs: new bn(1_796_342_400),
      resolved: false,
      winningSide: 0,
      name: [...Buffer.from(name)],
    } as unknown as MarketAccount;
  }

  it("decodes a live market row with a 50/50 price", () => {
    const row = toListedMarket(
      fakeAccount(builder, "SOL > 71.00 @ 2026-12-04T00:15:00Z"),
      "MarketPda11111111111111111111111111111111",
      7,
    );
    assert.ok(row);
    assert.equal(row.asset, "SOL");
    assert.equal(row.strike, 71);
    assert.ok(Math.abs(row.price - 0.5) < 1e-6, `price ${row.price}`); // i80f48 noise
    assert.equal(row.resolved, false);
    assert.equal(row.authority, builder.toBase58());
  });

  it("returns null for a non-StrikePulse market name", () => {
    assert.equal(
      toListedMarket(fakeAccount(builder, "someone else's market"), "x", 7),
      null,
    );
  });

  it("isStrikePulseMarket filters by name and (optionally) builder", () => {
    const acc = fakeAccount(builder, "SOL > 71.00 @ 2026-12-04T00:15:00Z");
    assert.equal(isStrikePulseMarket(acc), true);
    assert.equal(isStrikePulseMarket(acc, builder.toBase58()), true);
    assert.equal(isStrikePulseMarket(acc, other.toBase58()), false);
    assert.equal(isStrikePulseMarket(fakeAccount(builder, "random")), false);
  });
});
