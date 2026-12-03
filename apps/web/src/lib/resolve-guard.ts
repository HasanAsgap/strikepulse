/**
 * Resolve guard — the last check before ANY market is resolved on-chain.
 *
 * A market is resolved only if the Pyth price behind the decision is fresh
 * around the market's endTs and its confidence interval is small relative
 * to the price. A stale or low-confidence price is SKIPPED, never resolved
 * — an unresolved market can be retried next run; a wrongly resolved market
 * cannot be undone.
 *
 * Rules (identical in worker/resolver-lib.cjs — keep the two in sync):
 *  - Hermes (exact price at endTs + VAA): publishTime must be in
 *    [endTs, endTs + 120s]. Hermes returns the closest update at-or-after
 *    the requested time, so a publishTime far after endTs is not the price
 *    at endTs.
 *  - On-chain push (latest sponsored update): publishTime must be in
 *    [endTs - 900s, endTs + 300s]. Devnet SOL/BTC update ~every minute,
 *    ETH can lag hours — the proof records the actual publishTime, and the
 *    guard refuses to resolve on a price older than 15 minutes.
 *  - Both: price must be > 0 and conf must be <= 5% of price.
 *
 * The guard is pure and unit-tested (tests/resolve-guard.test.ts). The
 * decision (resolve or skip + reason) is logged by the caller on every run.
 */

import type { PythPriceProof } from "./pyth";

export interface GuardDecision {
  ok: boolean;
  /** Machine-readable reason: "ok" or the failing rule. */
  reason: string;
  /** Human-readable explanation, logged with the decision. */
  detail: string;
}

export const MAX_CONF_RATIO = 0.05; // conf must be <= 5% of price
export const HERMES_MAX_LAG_SECS = 120; // publishTime at most 120s after endTs
export const PUSH_MAX_AGE_SECS = 900; // publishTime at most 15 min before endTs
export const PUSH_MAX_LAG_SECS = 300; // publishTime at most 5 min after endTs

export function evaluateResolveGuard(
  proof: PythPriceProof,
  endTs: number,
): GuardDecision {
  if (!(proof.price > 0)) {
    return {
      ok: false,
      reason: "invalid-price",
      detail: `price ${proof.price} is not positive — refusing to resolve`,
    };
  }
  if (proof.conf < 0 || proof.conf > proof.price * MAX_CONF_RATIO) {
    return {
      ok: false,
      reason: "confidence-too-wide",
      detail:
        `confidence ${proof.conf} is more than 5% of price ${proof.price} ` +
        `(source: ${proof.source}) — refusing to resolve`,
    };
  }
  if (proof.source === "hermes") {
    if (proof.publishTime < endTs || proof.publishTime > endTs + HERMES_MAX_LAG_SECS) {
      return {
        ok: false,
        reason: "hermes-publish-time-out-of-window",
        detail:
          `Hermes publish_time ${proof.publishTime} is outside [endTs=${endTs}, ` +
          `endTs+${HERMES_MAX_LAG_SECS}s] — not the price at endTs, refusing to resolve`,
      };
    }
  } else {
    if (
      proof.publishTime < endTs - PUSH_MAX_AGE_SECS ||
      proof.publishTime > endTs + PUSH_MAX_LAG_SECS
    ) {
      return {
        ok: false,
        reason: "push-price-too-stale",
        detail:
          `on-chain push publish_time ${proof.publishTime} is outside ` +
          `[endTs-${PUSH_MAX_AGE_SECS}s, endTs+${PUSH_MAX_LAG_SECS}s] ` +
          `(endTs=${endTs}) — price is stale, refusing to resolve`,
      };
    }
  }
  return {
    ok: true,
    reason: "ok",
    detail:
      `price ${proof.price} (conf ${proof.conf}) at publish_time ` +
      `${proof.publishTime} for endTs ${endTs} via ${proof.source} — within guard window`,
  };
}

/** One-line decision log, written by the caller for every resolve attempt. */
export function formatDecisionLog(
  marketId: number,
  decision: GuardDecision,
): string {
  return `resolve-guard market=#${marketId} ok=${decision.ok} reason=${decision.reason} :: ${decision.detail}`;
}
