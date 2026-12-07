/**
 * Tests for verify-hermes.ts — Hermes URL shape, response parsing, and the
 * field-by-field comparison (incl. the honesty rules: unrecorded VAA is
 * PARTIAL, never MATCH; any differing comparable field is MISMATCH).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  compareHermesUpdate,
  hermesPriceUrl,
  parseHermesPriceResponse,
  priceDisplay,
} from "../src/lib/verify-hermes";

const RECORDED = {
  feedId: "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
  publishTime: 1796486462,
  rawPrice: "5413092896",
  expo: -8,
};

const LIVE = {
  rawPrice: "5413092896",
  expo: -8,
  publishTime: 1796486462,
  vaa: "AQID",
};

describe("hermesPriceUrl", () => {
  it("builds the exact Hermes price-at-timestamp URL (with &encoding=base64 for the VAA)", () => {
    assert.equal(
      hermesPriceUrl(RECORDED.feedId, RECORDED.publishTime),
      "https://hermes.pyth.network/v2/updates/price/1796486462?ids[]=ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d&encoding=base64",
    );
  });
});

describe("parseHermesPriceResponse", () => {
  it("parses a well-formed Hermes body, VAA from binary.data[0]", () => {
    const body = {
      binary: { data: ["AQID"], encoding: "base64" },
      parsed: [
        {
          id: RECORDED.feedId,
          price: { price: "5413092896", conf: "2311583", expo: -8, publish_time: 1796486462 },
        },
      ],
    };
    assert.deepEqual(parseHermesPriceResponse(body), LIVE);
  });

  it("ignores a (nonexistent) parsed[0].vaa — the VAA never lived there", () => {
    const body = {
      binary: { data: ["AQID"], encoding: "base64" },
      parsed: [
        {
          id: RECORDED.feedId,
          price: { price: "5413092896", conf: "2311583", expo: -8, publish_time: 1796486462 },
          vaa: "AAAA",
        },
      ],
    };
    assert.equal(parseHermesPriceResponse(body).vaa, "AQID");
  });

  it("throws on an empty parsed array", () => {
    assert.throws(() => parseHermesPriceResponse({ parsed: [] }), /no price updates/);
  });

  it("throws on a malformed update (missing publish_time)", () => {
    assert.throws(
      () => parseHermesPriceResponse({ parsed: [{ price: { price: "1", expo: -8 } }] }),
      /missing price \/ expo \/ publish_time/,
    );
  });

  it("tolerates a missing VAA as an empty string", () => {
    const body = {
      parsed: [{ price: { price: "5413092896", conf: "1", expo: -8, publish_time: 1796486462 } }],
    };
    assert.equal(parseHermesPriceResponse(body).vaa, "");
    const withEmptyBinary = {
      binary: { data: [], encoding: "base64" },
      parsed: [{ price: { price: "5413092896", conf: "1", expo: -8, publish_time: 1796486462 } }],
    };
    assert.equal(parseHermesPriceResponse(withEmptyBinary).vaa, "");
  });
});

describe("compareHermesUpdate", () => {
  it("is MATCH when price, publishTime and a recorded VAA all agree", () => {
    const r = compareHermesUpdate({ ...RECORDED, vaa: "AQID" }, LIVE);
    assert.equal(r.verdict, "match");
    assert.deepEqual(r.fields.map((f) => f.match), [true, true, true]);
  });

  it("is PARTIAL (never MATCH) when price and time agree but no VAA was recorded", () => {
    const r = compareHermesUpdate(RECORDED, LIVE);
    assert.equal(r.verdict, "partial");
    assert.deepEqual(r.fields.map((f) => f.match), [true, true, null]);
  });

  it("is MISMATCH when the live price differs", () => {
    const r = compareHermesUpdate(RECORDED, { ...LIVE, rawPrice: "5413092897" });
    assert.equal(r.verdict, "mismatch");
    assert.equal(r.fields[0].match, false);
  });

  it("is MISMATCH when the same human price arrives with a different exponent", () => {
    const r = compareHermesUpdate(RECORDED, { ...LIVE, rawPrice: "54130928960", expo: -9 });
    assert.equal(r.verdict, "mismatch");
  });

  it("is MISMATCH when the live publish time differs", () => {
    const r = compareHermesUpdate(RECORDED, { ...LIVE, publishTime: 1796486463 });
    assert.equal(r.verdict, "mismatch");
    assert.equal(r.fields[1].match, false);
  });

  it("is MISMATCH when a recorded VAA differs from the live VAA", () => {
    const r = compareHermesUpdate({ ...RECORDED, vaa: "AAAA" }, LIVE);
    assert.equal(r.verdict, "mismatch");
    assert.equal(r.fields[2].match, false);
  });

  it("renders price as raw × 10^expo", () => {
    assert.equal(priceDisplay("5413092896", -8), "5413092896 × 10^-8");
  });
});
