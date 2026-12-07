/**
 * Tests for pyth.ts — feed IDs, PDA derivation, PriceUpdateV2 decoding,
 * and resolution-side logic.
 *
 * The PDA vectors are the strongest pins here: derivePriceFeedAccount must
 * reproduce the two independently known sponsored accounts (SOL, USDC).
 * The JUP account is derived by the same formula — it is pinned here so a
 * formula change is caught before it silently points the resolver at the
 * wrong account.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  PYTH_FEEDS,
  PYTH_FEED_ACCOUNTS,
  decodePriceUpdateV2,
  derivePriceFeedAccount,
  parseMarketName,
  resolveSide,
  verifyInstructions,
  type PythPriceProof,
} from "../src/lib/pyth";

describe("PYTH_FEEDS", () => {
  it("holds the four verified feed IDs", () => {
    assert.equal(PYTH_FEEDS.SOL, "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d");
    assert.equal(PYTH_FEEDS.BTC, "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43");
    assert.equal(PYTH_FEEDS.ETH, "ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace");
    // JUP/USD — verified from the Hermes price_feeds list 4 Dec 2026.
    assert.equal(PYTH_FEEDS.JUP, "0a0408d619e9380abad35060f9192039ed5042fa6f82301d0e48bb52be830996");
  });
});

describe("derivePriceFeedAccount", () => {
  it("reproduces the known SOL sponsored account (bump 252)", () => {
    assert.equal(
      derivePriceFeedAccount(PYTH_FEEDS.SOL).toBase58(),
      "7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE",
    );
  });

  it("reproduces the known USDC sponsored account", () => {
    // USDC/USD feed ID verified from the Hermes price_feeds list 4 Dec 2026;
    // the account Dpw1...eFbX was verified live on devnet 3 Dec 2026.
    assert.equal(
      derivePriceFeedAccount("eaa020c61cc479712813461ce153894a96a6c00b21ed0cfc2798d1f9a9e9c94a").toBase58(),
      "Dpw1EAVrSB1ibxiDQyTAW6Zip3J4Btk2x4SgApQCeFbX",
    );
    assert.equal(PYTH_FEED_ACCOUNTS.SOL, "7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE");
    assert.equal(PYTH_FEED_ACCOUNTS.BTC, "4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo");
    assert.equal(PYTH_FEED_ACCOUNTS.ETH, "42amVS4KgzR9rA28tkVYqVXjq9Qa8dcZQMbH5EYFX6XC");
  });

  it("derives the JUP sponsored account from the JUP feed ID", () => {
    assert.equal(
      derivePriceFeedAccount(PYTH_FEEDS.JUP).toBase58(),
      "7dbob1psH1iZBS7qPsm3Kwbf5DzSXK8Jyg31CTgTnxH5",
    );
    assert.equal(PYTH_FEED_ACCOUNTS.JUP, "7dbob1psH1iZBS7qPsm3Kwbf5DzSXK8Jyg31CTgTnxH5");
  });
});

describe("decodePriceUpdateV2", () => {
  function craftBuffer(overrides: {
    verification?: number;
    price?: bigint;
    conf?: bigint;
    expo?: number;
    publishTime?: bigint;
    feedId?: string;
  }): Buffer {
    const buf = Buffer.alloc(134);
    Buffer.from("22f123639d7ef4cd", "hex").copy(buf, 0);
    buf[40] = overrides.verification ?? 1;
    Buffer.from(overrides.feedId ?? PYTH_FEEDS.SOL, "hex").copy(buf, 41);
    buf.writeBigInt64LE(overrides.price ?? 7_121_000_000n, 73); // 71.21 @ expo -8
    buf.writeBigUInt64LE(overrides.conf ?? 5_000_000n, 81); // 0.05
    buf.writeInt32LE(overrides.expo ?? -8, 89);
    buf.writeBigInt64LE(overrides.publishTime ?? 1_796_342_400n, 93);
    return buf;
  }

  it("decodes a well-formed PriceUpdateV2", () => {
    const d = decodePriceUpdateV2(craftBuffer({}));
    assert.equal(d.feedId, PYTH_FEEDS.SOL);
    assert.equal(d.price, 7_121_000_000n);
    assert.equal(d.conf, 5_000_000n);
    assert.equal(d.expo, -8);
    assert.equal(d.publishTime, 1_796_342_400n);
  });

  it("rejects a short buffer", () => {
    assert.throws(() => decodePriceUpdateV2(Buffer.alloc(50)), /too short/);
  });

  it("rejects a wrong discriminator", () => {
    const buf = craftBuffer({});
    buf[0] = 0x00;
    assert.throws(() => decodePriceUpdateV2(buf), /not a PriceUpdateV2/);
  });

  it("rejects a partly-verified update (verification level != 1)", () => {
    assert.throws(() => decodePriceUpdateV2(craftBuffer({ verification: 0 })), /partly verified/);
  });
});

describe("resolveSide / parseMarketName", () => {
  it("price above strike resolves YES, at-or-below resolves NO", () => {
    assert.equal(resolveSide(71.21, 71), "yes");
    assert.equal(resolveSide(70.99, 71), "no");
    assert.equal(resolveSide(71, 71), "no");
  });

  it("parses a market name back into asset + strike", () => {
    assert.deepEqual(parseMarketName("SOL > 200.00 @ 2026-12-03T10:00:00Z"), {
      asset: "SOL",
      strike: 200,
    });
    assert.equal(parseMarketName("garbage"), null);
    assert.equal(parseMarketName("DOGE > 0.20 @ 2026-12-03T10:00:00Z"), null);
  });
});

describe("verifyInstructions", () => {
  it("Hermes instructions point at the Hermes URL + publish time", () => {
    const proof: PythPriceProof = {
      source: "hermes",
      asset: "SOL",
      feedId: PYTH_FEEDS.SOL,
      publishTime: 1_796_342_400,
      price: 71.21,
      rawPrice: "7121000000",
      expo: -8,
      conf: 0.05,
      vaa: "AAAA",
      hermesUrl: "https://hermes.pyth.network/v2/updates/price/1796342400?ids[]=ef0d8b6f",
    };
    const s = verifyInstructions(proof);
    assert.ok(s.includes("https://hermes.pyth.network/v2/updates/price/1796342400"));
    assert.ok(s.includes("1796342400"));
  });

  it("on-chain instructions name the account, slot and feed", () => {
    const proof: PythPriceProof = {
      source: "onchain-push",
      asset: "SOL",
      feedId: PYTH_FEEDS.SOL,
      publishTime: 1_796_342_400,
      price: 71.21,
      rawPrice: "7121000000",
      expo: -8,
      conf: 0.05,
      account: "7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE",
      slot: 123456,
    };
    const s = verifyInstructions(proof);
    assert.ok(s.includes("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE"));
    assert.ok(s.includes("123456"));
    assert.ok(s.includes(PYTH_FEEDS.SOL));
  });
});
