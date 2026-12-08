/**
 * Regression test — ronde 11 P0 #3 (LVR 1,000,000x).
 *
 * expectedDailyLvr()/poolValue() work in RAW micro-units (6 dp). The old
 * PayoffVisualizer printed the raw value with an "mUSDC" label, so market
 * 133632560351289 showed "Estimated daily LVR: 10104474.25 mUSDC" on a
 * 20 mUSDC pool (verified live 8 Dec 2026: raw 10,177,291 vs pool
 * 19.66 mUSDC). The fix divides by 1e6. This test pins the unit contract:
 * the raw number is ~1e6x the human number, and the human daily LVR is
 * below the pool value.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { expectedDailyLvr, phi, poolValue } from "@pm-amm/sdk/math";

describe("LVR units (P0 #3)", () => {
  it("raw daily LVR is ~1e6x the human value, and human LVR is below pool value", () => {
    const price = 0.5;
    const poolHuman = 20; // mUSDC
    const remainingSecs = 86400; // 24 h left
    // lEff that gives exactly a 20 mUSDC pool at price 0.5.
    const lEff = (poolHuman * 1e6) / phi(0);
    assert.ok(Math.abs(poolValue(price, lEff) / 1e6 - poolHuman) < 0.001);

    const raw = expectedDailyLvr(price, lEff, remainingSecs);
    const human = raw / 1e6;
    // At 24 h remaining, daily LVR = pool / 2.
    assert.ok(Math.abs(human - 10) < 0.01, `human daily LVR ${human}, want ~10 mUSDC`);
    assert.ok(raw > 1e6, `raw ${raw} must be micro-units, not mUSDC`);
    assert.ok(human < poolHuman, `human LVR ${human} must be below pool ${poolHuman}`);
    // The old bug: printing `raw` with an "mUSDC" label.
    assert.ok(raw / poolHuman > 100_000, "raw value would read as a million-x bug if labelled mUSDC");
  });

  it("returns 0 at expiry (no LVR on a dead market)", () => {
    assert.equal(expectedDailyLvr(0.5, 1e6, 0), 0);
  });
});
