/**
 * Resolve guard (worker mirror) — the last check before ANY market is
 * resolved on-chain by worker/resolver.cjs.
 *
 * This is the CommonJS twin of apps/web/src/lib/resolve-guard.ts. The two
 * MUST stay in sync (same constants, same windows, same reasons) — the
 * worker runs standalone in GitHub Actions where the TS source is not
 * compiled. Both are unit-tested (worker/tests/resolver-guard.test.cjs and
 * apps/web/tests/resolve-guard.test.ts); if you change a rule, change it in
 * both places and in both test files.
 *
 * Rules:
 *  - Hermes (exact price at endTs + VAA): publishTime in [endTs, endTs+120s].
 *  - On-chain push (latest sponsored update): publishTime in
 *    [endTs-900s, endTs+300s]. Devnet SOL/BTC update ~every minute, ETH can
 *    lag hours — a price older than 15 minutes is refused.
 *  - Both: price > 0 and conf <= 5% of price.
 * A failing guard SKIPS the resolution (never resolves on a bad price) and
 * the skip + reason are logged. The decision is logged on every attempt.
 */

const MAX_CONF_RATIO = 0.05; // conf must be <= 5% of price
const HERMES_MAX_LAG_SECS = 120; // publishTime at most 120s after endTs
const PUSH_MAX_AGE_SECS = 900; // publishTime at most 15 min before endTs
const PUSH_MAX_LAG_SECS = 300; // publishTime at most 5 min after endTs

function evaluateResolveGuard(proof, endTs) {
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

function formatDecisionLog(marketId, decision) {
  return `resolve-guard market=#${marketId} ok=${decision.ok} reason=${decision.reason} :: ${decision.detail}`;
}

module.exports = {
  MAX_CONF_RATIO,
  HERMES_MAX_LAG_SECS,
  PUSH_MAX_AGE_SECS,
  PUSH_MAX_LAG_SECS,
  evaluateResolveGuard,
  formatDecisionLog,
};
