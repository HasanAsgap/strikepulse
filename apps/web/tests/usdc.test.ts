/**
 * Tests for usdc.ts — the unit conversions behind the #1 pitfall:
 * createMarket takes HUMAN units, swap takes RAW 6-decimal units.
 * A 1,000,000x mix-up here is a real-money bug, so the conversions are
 * pinned by tests and all call sites must use these helpers.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { USDC_DECIMALS, USDC_RAW_PER_HUMAN, toHumanUnits, toRawUnits } from "../src/lib/usdc";

describe("USDC units", () => {
  it("1 USDC = 1,000,000 raw units (6 decimals)", () => {
    assert.equal(USDC_DECIMALS, 6);
    assert.equal(USDC_RAW_PER_HUMAN, 1_000_000);
  });

  it("converts human -> raw (the createMarket direction)", () => {
    assert.equal(toRawUnits(5), 5_000_000);
    assert.equal(toRawUnits(50), 50_000_000);
    assert.equal(toRawUnits(0.5), 500_000);
    assert.equal(toRawUnits(0), 0);
  });

  it("converts raw -> human (the swap direction)", () => {
    assert.equal(toHumanUnits(5_000_000), 5);
    assert.equal(toHumanUnits(50_000_000), 50);
    assert.equal(toHumanUnits(0), 0);
  });

  it("round-trips", () => {
    assert.equal(toHumanUnits(toRawUnits(12.34)), 12.34);
  });

  it("floors sub-micro amounts instead of rounding up", () => {
    assert.equal(toRawUnits(0.0000009), 0);
  });

  it("rejects negative, NaN and infinite amounts", () => {
    assert.throws(() => toRawUnits(-1), /invalid human USDC/);
    assert.throws(() => toRawUnits(NaN), /invalid human USDC/);
    assert.throws(() => toRawUnits(Infinity), /invalid human USDC/);
    assert.throws(() => toHumanUnits(-5_000_000), /invalid raw USDC/);
  });
});
