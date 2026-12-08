/**
 * Roll guard — the last check before the keeper creates ANY market.
 *
 * Two rules, both learned from the 8 Dec 2026 drain (builder wallet
 * 14.35 SOL -> 0.0065 SOL in ~7 hours):
 *
 *  1. BALANCE (`evaluateRollGuard`): never create when the builder's SOL
 *     is below the reserve. Resolves are cheap (fee only, ~5,000 lamports)
 *     and keep running so live markets still settle; creation stops so a
 *     thin wallet cannot be drained to zero by the roll loop. The guard is
 *     evaluated fresh every run from the live balance, so creation resumes
 *     automatically after a top-up.
 *
 *  2. LIVE-MATCH (`isLiveMarket`): a market counts as live for a slot
 *     when its on-chain duration is within LIVE_TOLERANCE_SECS of the
 *     slot duration. The keeper computes endTs = now + duration and the
 *     program stamps startTs when the create instruction executes, a few
 *     seconds later — so endTs - startTs is ALWAYS a few seconds short of
 *     the nominal duration and an exact `=== duration` check NEVER matches
 *     a real market (proven by the registry: live 24h markets measure
 *     86392-86398s, never 86400). The exact check made every run re-create
 *     every slot: ~3 PDA creates (0.05059 SOL each) + 6 legacy creates
 *     per run, every 5 minutes — the drain.
 *     The tolerance (300s) cannot confuse slots: durations are 900 /
 *     3600 / 86400, gaps >= 2700s.
 *
 * Pure functions, no RPC — unit-tested in tests/roll-guard.test.cjs.
 * Wired into worker/resolver.cjs (ROLL section).
 */

const MIN_ROLL_RESERVE_LAMPORTS = 1_000_000_000; // 1 SOL
const LIVE_TOLERANCE_SECS = 300; // 5 min; covers create-execution lag, cannot confuse slots

/**
 * Balance gate for market creation.
 * @param {number} solLamports - builder SOL balance in lamports.
 * @returns {{ ok: boolean, reason: string, detail: string }}
 */
function evaluateRollGuard(solLamports) {
  const sol = solLamports / 1e9;
  if (!(solLamports >= MIN_ROLL_RESERVE_LAMPORTS)) {
    return {
      ok: false,
      reason: "low-balance",
      detail:
        `builder balance ${sol.toFixed(4)} SOL is below the ` +
        `${MIN_ROLL_RESERVE_LAMPORTS / 1e9} SOL roll reserve — refusing to create markets ` +
        `(resolves still run; top up the builder to resume rolling)`,
    };
  }
  return {
    ok: true,
    reason: "ok",
    detail: `builder balance ${sol.toFixed(4)} SOL is above the roll reserve — rolling allowed`,
  };
}

/**
 * Does this market count as the live market for an (asset, duration) slot?
 * @param {{ name: string, endTs: number, startTs: number, resolved: boolean }} market
 *   Decoded market fields (name already decoded to a string, timestamps in seconds).
 * @param {string} asset - e.g. "SOL".
 * @param {number} duration - slot duration in seconds (900 / 3600 / 86400).
 * @param {number} now - current unix time in seconds.
 * @returns {boolean}
 */
function isLiveMarket(market, asset, duration, now) {
  if (market.resolved) return false;
  if (!(market.endTs > now)) return false;
  if (!market.name.startsWith(`${asset} > `)) return false;
  const actual = market.endTs - market.startTs;
  return Math.abs(actual - duration) <= LIVE_TOLERANCE_SECS;
}

function formatRollGuardLog(guard) {
  return `roll-guard ok=${guard.ok} reason=${guard.reason} :: ${guard.detail}`;
}

module.exports = {
  MIN_ROLL_RESERVE_LAMPORTS,
  LIVE_TOLERANCE_SECS,
  evaluateRollGuard,
  isLiveMarket,
  formatRollGuardLog,
};
