/**
 * Tests for worker/resolver-lib.cjs — the CommonJS twin of
 * apps/web/src/lib/resolve-guard.ts. The two MUST stay in sync; the cases
 * here mirror apps/web/tests/resolve-guard.test.ts boundary for boundary.
 */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  evaluateResolveGuard,
  formatDecisionLog,
} = require("../resolver-lib.cjs");

const END_TS = 1796342400;

function proof(overrides = {}) {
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

describe("evaluateResolveGuard (worker) — Hermes", () => {
  it("accepts at endTs and up to +120s", () => {
    assert.equal(evaluateResolveGuard(proof(), END_TS).ok, true);
    assert.equal(evaluateResolveGuard(proof({ publishTime: END_TS + 120 }), END_TS).ok, true);
  });

  it("rejects +121s and before endTs", () => {
    assert.equal(evaluateResolveGuard(proof({ publishTime: END_TS + 121 }), END_TS).reason, "hermes-publish-time-out-of-window");
    assert.equal(evaluateResolveGuard(proof({ publishTime: END_TS - 1 }), END_TS).reason, "hermes-publish-time-out-of-window");
  });
});

describe("evaluateResolveGuard (worker) — on-chain push", () => {
  const push = (overrides = {}) =>
    proof({ source: "onchain-push", account: "7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE", slot: 1, ...overrides });

  it("accepts at endTs, -900s and +300s (boundaries)", () => {
    assert.equal(evaluateResolveGuard(push(), END_TS).ok, true);
    assert.equal(evaluateResolveGuard(push({ publishTime: END_TS - 900 }), END_TS).ok, true);
    assert.equal(evaluateResolveGuard(push({ publishTime: END_TS + 300 }), END_TS).ok, true);
  });

  it("rejects -901s and +301s (stale)", () => {
    assert.equal(evaluateResolveGuard(push({ publishTime: END_TS - 901 }), END_TS).reason, "push-price-too-stale");
    assert.equal(evaluateResolveGuard(push({ publishTime: END_TS + 301 }), END_TS).reason, "push-price-too-stale");
  });
});

describe("evaluateResolveGuard (worker) — price / confidence sanity", () => {
  it("rejects a zero price and a >5% confidence", () => {
    assert.equal(evaluateResolveGuard(proof({ price: 0 }), END_TS).reason, "invalid-price");
    assert.equal(evaluateResolveGuard(proof({ price: 100, conf: 5.01 }), END_TS).reason, "confidence-too-wide");
    assert.equal(evaluateResolveGuard(proof({ price: 100, conf: 5 }), END_TS).ok, true);
  });
});

describe("formatDecisionLog (worker)", () => {
  it("renders a one-line log with market, verdict and reason", () => {
    const line = formatDecisionLog(7, { ok: false, reason: "push-price-too-stale", detail: "stale" });
    assert.ok(line.includes("market=#7"));
    assert.ok(line.includes("ok=false"));
    assert.ok(line.includes("push-price-too-stale"));
  });
});
