/**
 * Tests for worker/roll-guard.cjs — the balance gate + live-match rule
 * that stop the keeper from draining the builder wallet (8 Dec 2026:
 * 14.35 SOL -> 0.0065 SOL in ~7h).
 *
 * The live-match cases use the real registry values: live 24h markets
 * measure 86392-86398s on-chain, never exactly 86400 — the exact
 * `=== duration` check the old code used could never match them.
 */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  MIN_ROLL_RESERVE_LAMPORTS,
  LIVE_TOLERANCE_SECS,
  evaluateRollGuard,
  isLiveMarket,
  formatRollGuardLog,
} = require("../roll-guard.cjs");

const NOW = 1796716800; // 2026-12-08 08:00 UTC

function market(overrides = {}) {
  return {
    name: "SOL > 150.00 @ 2026-12-09T08:00:00Z",
    endTs: NOW + 86400,
    startTs: NOW,
    resolved: false,
    ...overrides,
  };
}

describe("evaluateRollGuard (balance gate)", () => {
  it("holds below the 1 SOL reserve and goes at/above it", () => {
    assert.equal(evaluateRollGuard(0).ok, false);
    assert.equal(evaluateRollGuard(0).reason, "low-balance");
    assert.equal(evaluateRollGuard(500_000_000).ok, false); // 0.5 SOL
    assert.equal(evaluateRollGuard(999_999_999).ok, false); // 1 lamport short
    assert.equal(evaluateRollGuard(MIN_ROLL_RESERVE_LAMPORTS).ok, true); // exactly 1 SOL
    assert.equal(evaluateRollGuard(5_000_000_000).ok, true); // 5 SOL
  });

  it("names the reserve in the detail", () => {
    assert.ok(evaluateRollGuard(0).detail.includes("1 SOL"));
    assert.ok(evaluateRollGuard(5_000_000_000).detail.includes("5.0000 SOL"));
  });
});

describe("isLiveMarket (duration tolerance)", () => {
  it("accepts exact duration and the real on-chain 86392-86398s values", () => {
    assert.equal(isLiveMarket(market(), "SOL", 86400, NOW), true);
    for (const actual of [86392, 86394, 86395, 86396, 86397, 86398]) {
      const m = market({ endTs: NOW + actual, startTs: NOW });
      assert.equal(isLiveMarket(m, "SOL", 86400, NOW), true, `actual ${actual}s must count as live`);
    }
  });

  it("accepts the same lag on 15m/1h slots", () => {
    assert.equal(isLiveMarket(market({ endTs: NOW + 895, startTs: NOW }), "SOL", 900, NOW), true);
    assert.equal(isLiveMarket(market({ endTs: NOW + 3595, startTs: NOW }), "SOL", 3600, NOW), true);
  });

  it("rejects a duration outside the tolerance (cannot confuse slots)", () => {
    // 301s short of 86400: outside the 300s tolerance.
    assert.equal(isLiveMarket(market({ endTs: NOW + 86099, startTs: NOW }), "SOL", 86400, NOW), false);
    // A 15m market must never count as the live 1h market and vice versa.
    assert.equal(isLiveMarket(market({ endTs: NOW + 900, startTs: NOW }), "SOL", 3600, NOW), false);
    assert.equal(isLiveMarket(market({ endTs: NOW + 3600, startTs: NOW }), "SOL", 900, NOW), false);
    assert.equal(LIVE_TOLERANCE_SECS, 300);
  });

  it("rejects resolved, expired and wrong-asset markets", () => {
    assert.equal(isLiveMarket(market({ resolved: true }), "SOL", 86400, NOW), false);
    assert.equal(isLiveMarket(market({ endTs: NOW - 1 }), "SOL", 86400, NOW), false);
    assert.equal(isLiveMarket(market({ name: "BTC > 90000.00 @ 2026-12-09T08:00:00Z" }), "SOL", 86400, NOW), false);
    assert.equal(isLiveMarket(market({ name: "BTC > 90000.00 @ 2026-12-09T08:00:00Z" }), "BTC", 86400, NOW), true);
  });
});

describe("formatRollGuardLog", () => {
  it("renders a one-line log with verdict and reason", () => {
    const line = formatRollGuardLog(evaluateRollGuard(0));
    assert.ok(line.includes("ok=false"));
    assert.ok(line.includes("low-balance"));
    assert.ok(formatRollGuardLog(evaluateRollGuard(5e9)).includes("ok=true"));
  });
});
