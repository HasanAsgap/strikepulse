/**
 * Tests for lib/verify-input.ts — the ronde 6 fix that lets
 * GET /api/proof/<id>/verify run bare: the recorded values are loaded
 * from the stored proof server-side instead of demanded as query params.
 *
 * Rules under test: explicit valid query params win; a bare call falls
 * back to the stored proof (VAA included); push-based proofs are never
 * exact-verified (unfair MISMATCH risk — same rule as lib/ssr-verify);
 * no params and no stored proof stays a "missing" result.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  recordedVerifyInput,
  resolveVerifyInput,
  type QueryVerifyInput,
} from "../src/lib/verify-input";
import type { RawDoc } from "../src/lib/load-proof";

const FEED_ID = "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";

const HERMES_DOC: RawDoc = {
  marketId: 133979170113749,
  pyth: {
    source: "hermes",
    asset: "SOL",
    feedId: FEED_ID,
    publishTime: 1796581808,
    price: 61.58723287,
    rawPrice: "6158723287",
    expo: -8,
    vaa: "UE5BVQEAAAAC",
  },
};

const E2E_DOC: RawDoc = {
  marketId: 188963339362521,
  steps: {
    createMarket: {
      marketId: 188963339362521,
      marketPda: "GZYj7bHjoorXVnAhEJsqUjHmYzCd5mFXggzBdGLYLdoQ",
      name: "SOL > 61.00 @ 2026-12-07T12:52:02Z",
      strike: 61,
      endTs: 1796647928,
      signature: "create-sig",
    },
    resolve: {
      feedAccount: "7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE",
      priceAt: 61.5,
      publishTime: 1796647928,
      side: "yes",
      signature: "resolve-sig",
    },
    claimWinnings: "claim-sig",
  },
  completedAt: "2026-12-07T12:55:00Z",
};

const EMPTY_QUERY: QueryVerifyInput = {
  feedId: "",
  publishTime: NaN,
  rawPrice: "",
  expo: NaN,
};

const VALID_QUERY: QueryVerifyInput = {
  feedId: FEED_ID,
  publishTime: 1796581808,
  rawPrice: "6158723287",
  expo: -8,
  vaa: "OVERRIDE",
};

describe("recordedVerifyInput", () => {
  it("extracts feedId/publishTime/rawPrice/expo/vaa from a Hermes proof", () => {
    const out = recordedVerifyInput(HERMES_DOC);
    assert.ok(out);
    assert.equal(out.source, "hermes");
    assert.deepEqual(out.input, {
      feedId: FEED_ID,
      publishTime: 1796581808,
      rawPrice: "6158723287",
      expo: -8,
      vaa: "UE5BVQEAAAAC",
    });
  });

  it("normalises an E2E doc and reports onchain-push with no VAA", () => {
    const out = recordedVerifyInput(E2E_DOC);
    assert.ok(out);
    assert.equal(out.source, "onchain-push");
    assert.equal(out.input.feedId, FEED_ID);
    assert.equal(out.input.publishTime, 1796647928);
    assert.equal(out.input.rawPrice, "6150000000");
    assert.equal(out.input.expo, -8);
    assert.equal(out.input.vaa, undefined);
  });

  it("returns null when the pyth block is missing or incomplete", () => {
    assert.equal(recordedVerifyInput({ marketId: 1 }), null);
    assert.equal(
      recordedVerifyInput({ pyth: { source: "hermes", feedId: "zz", publishTime: 1, rawPrice: "1", expo: -8 } }),
      null,
    );
  });
});

describe("resolveVerifyInput", () => {
  it("explicit valid query params win and the loader is never called", async () => {
    let called = 0;
    const out = await resolveVerifyInput(133979170113749, VALID_QUERY, async () => {
      called += 1;
      return null;
    });
    assert.deepEqual(out, { ok: true, input: VALID_QUERY });
    assert.equal(called, 0);
  });

  it("a bare call falls back to the stored proof, VAA included", async () => {
    const out = await resolveVerifyInput(133979170113749, EMPTY_QUERY, async () => HERMES_DOC);
    assert.ok(out.ok);
    if (out.ok) assert.equal(out.input.vaa, "UE5BVQEAAAAC");
  });

  it("a bare call on a push proof reports push-proof, never a verdict input", async () => {
    const out = await resolveVerifyInput(188963339362521, EMPTY_QUERY, async () => E2E_DOC);
    assert.deepEqual(out, { ok: false, reason: "push-proof" });
  });

  it("no params and no stored proof reports missing", async () => {
    const out = await resolveVerifyInput(133979170113749, EMPTY_QUERY, async () => null);
    assert.deepEqual(out, { ok: false, reason: "missing" });
  });

  it("an invalid marketId reports missing without calling the loader", async () => {
    let called = 0;
    const out = await resolveVerifyInput(-1, EMPTY_QUERY, async () => {
      called += 1;
      return HERMES_DOC;
    });
    assert.deepEqual(out, { ok: false, reason: "missing" });
    assert.equal(called, 0);
  });
});
