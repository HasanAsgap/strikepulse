/**
 * Tests for relayer-limit.ts — the /api/fund-burner rate limits.
 * Caps: 1 funding per wallet per 24 h, 10 per IP per hour, 50 globally
 * per day (= 1 SOL/day max at 0.02 SOL per funding).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  checkFundLimit,
  FUND_LIMITS,
  type FundAttempt,
} from "../src/lib/relayer-limit";

function attempts(
  ...rows: Array<[string, string, number]>
): FundAttempt[] {
  return rows.map(([wallet, ip, atMs]) => ({ wallet, ip, atMs }));
}

describe("checkFundLimit", () => {
  it("allows the first funding for a fresh wallet", () => {
    assert.deepEqual(checkFundLimit([], "W1", "1.2.3.4", 1_000_000), {
      allowed: true,
    });
  });

  it("denies a second funding for the same wallet within 24 h", () => {
    const prior = attempts(["W1", "1.2.3.4", 1_000_000]);
    const d = checkFundLimit(prior, "W1", "9.9.9.9", 1_000_000 + 60_000);
    assert.equal(d.allowed, false);
    assert.match(d.reason ?? "", /24 h/);
    assert.ok((d.retryAfterSecs ?? 0) > 0);
  });

  it("allows the same wallet again after 24 h", () => {
    const prior = attempts(["W1", "1.2.3.4", 1_000_000]);
    assert.deepEqual(
      checkFundLimit(
        prior,
        "W1",
        "1.2.3.4",
        1_000_000 + FUND_LIMITS.perWalletMs + 1000,
      ),
      { allowed: true },
    );
  });

  it("denies when one IP funds 10 wallets in an hour", () => {
    const prior = attempts(
      ...Array.from(
        { length: 10 },
        (_, i) => [`W${i}`, "1.2.3.4", 1_000_000 + i * 1000] as [string, string, number],
      ),
    );
    const d = checkFundLimit(prior, "W10", "1.2.3.4", 1_000_000 + 600_000);
    assert.equal(d.allowed, false);
    assert.match(d.reason ?? "", /hour/);
  });

  it("denies when the global daily cap is reached", () => {
    const prior = attempts(
      ...Array.from(
        { length: FUND_LIMITS.perDayGlobal },
        (_, i) =>
          [`W${i}`, `10.0.0.${i}`, 1_000_000 + i * 1000] as [string, string, number],
      ),
    );
    const d = checkFundLimit(prior, "WX", "9.9.9.9", 1_000_000 + 3_600_000);
    assert.equal(d.allowed, false);
    assert.match(d.reason ?? "", /daily relayer cap/);
  });
});
