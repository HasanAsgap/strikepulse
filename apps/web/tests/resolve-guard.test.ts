/**
 * Tests for resolve-guard.ts — the last check before any market resolves.
 * A wrongly resolved market cannot be undone, so every boundary of the
 * guard windows is pinned here.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  evaluateResolveGuard,
  formatDecisionLog,
  type GuardDecision,
} from "../src/lib/resolve-guard";
import type { PythPriceProof } from "../src/lib/pyth";

const END_TS = 1_796_342_400;

function proof(overrides: Partial<PythPriceProof> = {}): PythPriceProof {
  return {
    source: "hermes",
    asset: "SOL",
    feedId: "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
    publishTime: END_TS,
    price: 71.21,
    rawPrice: "7121000000",
    expo: -8,
    conf: 0.05,
    ...overrides,
  };
}

describe("evaluateResolveGuard — Hermes", () => {
  it("accepts a Hermes price published exactly at endTs", () => {
    const d = evaluateResolveGuard(proof(), END_TS);
    assert.equal(d.ok, true);
    assert.equal(d.reason, "ok");
  });

  it("accepts a Hermes price up to 120s after endTs", () => {
    assert.equal(evaluateResolveGuard(proof({ publishTime: END_TS + 120 }), END_TS).ok, true);
  });

  it("rejects a Hermes price 121s after endTs", () => {
    const d = evaluateResolveGuard(proof({ publishTime: END_TS + 121 }), END_TS);
    assert.equal(d.ok, false);
    assert.equal(d.reason, "hermes-publish-time-out-of-window");
  });

  it("rejects a Hermes price published before endTs", () => {
    const d = evaluateResolveGuard(proof({ publishTime: END_TS - 1 }), END_TS);
    assert.equal(d.ok, false);
    assert.equal(d.reason, "hermes-publish-time-out-of-window");
  });
});

describe("evaluateResolveGuard — on-chain push", () => {
  const push = (overrides: Partial<PythPriceProof> = {}) =>
    proof({ source: "onchain-push", account: "7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE", slot: 1, ...overrides });

  it("accepts a push price at endTs", () => {
    assert.equal(evaluateResolveGuard(push(), END_TS).ok, true);
  });

  it("accepts a push price 15 minutes old (boundary)", () => {
    assert.equal(evaluateResolveGuard(push({ publishTime: END_TS - 900 }), END_TS).ok, true);
  });

  it("rejects a push price 901 seconds old (stale)", () => {
    const d = evaluateResolveGuard(push({ publishTime: END_TS - 901 }), END_TS);
    assert.equal(d.ok, false);
    assert.equal(d.reason, "push-price-too-stale");
  });

  it("accepts a push price up to 5 minutes after endTs", () => {
    assert.equal(evaluateResolveGuard(push({ publishTime: END_TS + 300 }), END_TS).ok, true);
  });

  it("rejects a push price 301 seconds after endTs", () => {
    const d = evaluateResolveGuard(push({ publishTime: END_TS + 301 }), END_TS);
    assert.equal(d.ok, false);
    assert.equal(d.reason, "push-price-too-stale");
  });
});

describe("evaluateResolveGuard — price / confidence sanity", () => {
  it("rejects a zero or negative price", () => {
    assert.equal(evaluateResolveGuard(proof({ price: 0 }), END_TS).reason, "invalid-price");
    assert.equal(evaluateResolveGuard(proof({ price: -5 }), END_TS).reason, "invalid-price");
  });

  it("accepts confidence at exactly 5% of price, rejects above", () => {
    assert.equal(evaluateResolveGuard(proof({ price: 100, conf: 5 }), END_TS).ok, true);
    const d = evaluateResolveGuard(proof({ price: 100, conf: 5.01 }), END_TS);
    assert.equal(d.ok, false);
    assert.equal(d.reason, "confidence-too-wide");
  });

  it("rejects a negative confidence", () => {
    assert.equal(evaluateResolveGuard(proof({ conf: -1 }), END_TS).reason, "confidence-too-wide");
  });
});

describe("formatDecisionLog", () => {
  it("renders a one-line log with market, verdict and reason", () => {
    const d: GuardDecision = { ok: false, reason: "push-price-too-stale", detail: "stale" };
    const line = formatDecisionLog(7, d);
    assert.ok(line.includes("market=#7"));
    assert.ok(line.includes("ok=false"));
    assert.ok(line.includes("push-price-too-stale"));
  });
});
