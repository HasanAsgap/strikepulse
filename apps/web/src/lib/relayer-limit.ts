/**
 * Rate limits for the /api/fund-burner relayer (pure, unit-testable).
 *
 * The relayer hands out starter devnet SOL (0.02 SOL) so a fresh burner
 * wallet can pay transaction fees when the pm-AMM faucet is capped. The
 * caps below bound the worst case drain from the builder wallet:
 *   - 1 funding per wallet per 24 h
 *   - 10 fundings per IP per hour
 *   - 50 fundings globally per day (= 1 SOL/day max)
 *
 * The ledger lives in the route's module memory (per server instance);
 * on serverless that is best-effort, not a guarantee — the caps are a
 * safety rail, not an accounting system. mUSDC is NOT funded here; it
 * still comes from the pm-AMM faucet.
 */
export interface FundAttempt {
  wallet: string;
  ip: string;
  atMs: number;
}

export const FUND_LIMITS = {
  /** Starter devnet SOL per funding. */
  amountSol: 0.02,
  /** One funding per wallet per day. */
  perWalletMs: 24 * 60 * 60 * 1000,
  /** Max fundings from one IP per hour. */
  perIpPerHour: 10,
  /** Global ceiling: 50 fundings/day = 1 SOL/day max. */
  perDayGlobal: 50,
} as const;

export interface LimitDecision {
  allowed: boolean;
  reason?: string;
  retryAfterSecs?: number;
}

export function checkFundLimit(
  attempts: FundAttempt[],
  wallet: string,
  ip: string,
  nowMs: number,
): LimitDecision {
  const dayAgo = nowMs - 24 * 60 * 60 * 1000;
  const hourAgo = nowMs - 60 * 60 * 1000;
  const lastWallet = attempts
    .filter((a) => a.wallet === wallet)
    .sort((x, y) => y.atMs - x.atMs)[0];
  if (lastWallet && nowMs - lastWallet.atMs < FUND_LIMITS.perWalletMs) {
    return {
      allowed: false,
      reason: "this wallet was already funded in the last 24 h",
      retryAfterSecs: Math.ceil(
        (FUND_LIMITS.perWalletMs - (nowMs - lastWallet.atMs)) / 1000,
      ),
    };
  }
  const ipHour = attempts.filter((a) => a.ip === ip && a.atMs > hourAgo).length;
  if (ipHour >= FUND_LIMITS.perIpPerHour) {
    return {
      allowed: false,
      reason: "too many fundings from this network in the last hour",
      retryAfterSecs: 3600,
    };
  }
  const dayCount = attempts.filter((a) => a.atMs > dayAgo).length;
  if (dayCount >= FUND_LIMITS.perDayGlobal) {
    return {
      allowed: false,
      reason: "daily relayer cap reached — try again tomorrow",
      retryAfterSecs: 86400,
    };
  }
  return { allowed: true };
}
