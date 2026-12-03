/**
 * USDC unit conversions — the #1 technical pitfall in this repo.
 *
 * `send.createMarket` / `depositLiquidity` take HUMAN units (50 = 50 USDC),
 * while `send.swap` / `send.redeemPair` take RAW 6-decimal units
 * (5_000_000 = 5 USDC). Mixing them up is a 1,000,000x error. Every
 * conversion in the codebase must go through these two helpers, never
 * through a bare `* 1e6` / `/ 1e6` inline.
 */

export const USDC_DECIMALS = 6;
export const USDC_RAW_PER_HUMAN = 1_000_000;

/** Human USDC (e.g. 5) -> raw 6-decimal units (5_000_000). Floors sub-micro amounts. */
export function toRawUnits(human: number): number {
  if (!Number.isFinite(human) || human < 0) {
    throw new Error(`invalid human USDC amount: ${human}`);
  }
  return Math.floor(human * USDC_RAW_PER_HUMAN);
}

/** Raw 6-decimal units (5_000_000) -> human USDC (5). */
export function toHumanUnits(raw: number): number {
  if (!Number.isFinite(raw) || raw < 0) {
    throw new Error(`invalid raw USDC amount: ${raw}`);
  }
  return raw / USDC_RAW_PER_HUMAN;
}
