/**
 * StrikePulse rolling markets — naming, strike rounding, listing filter.
 *
 * A StrikePulse market name encodes everything the resolver and the UI need:
 *   "SOL > 212.00 @ 2026-12-03T10:00:00Z"
 *     ^asset  ^strike   ^expiry (ISO, == endTs)
 *
 * The strike is the Pyth spot price at creation, rounded to a clean increment
 * so the market starts near 50/50 and reads like a real price-strike product.
 */

import type { MarketAccount } from "@pm-amm/sdk";
import { marketState } from "./pm-amm-helpers";

/**
 * The SDK stores market/vault names as byte arrays (number[]). Decode to a
 * UTF-8 string, stripping trailing NUL padding.
 */
export function decodeName(name: number[] | string): string {
  if (typeof name === "string") return name;
  const bytes = name.filter((b) => b !== 0);
  return Buffer.from(bytes).toString("utf8");
}

export const ROLLING_ASSETS = ["SOL", "BTC", "ETH"] as const;
export type RollingAsset = (typeof ROLLING_ASSETS)[number];

/** Durations offered (seconds). On-chain minimum is 300. */
// 15m dropped 8 Dec 2026 — burn control (see worker/resolver.cjs).
export const ROLLING_DURATIONS = [3600, 86400] as const;

/** Seed liquidity (human mUSDC) the builder deposits per rolling market. */
export const ROLLING_SEED_USDC = 20;

/** Strike rounding increment per asset (keeps the strike human-readable). */
export const STRIKE_STEP: Record<string, number> = {
  SOL: 1,
  BTC: 100,
  ETH: 10,
  // JUP (~$0.22): configured, no JUP market exists yet. Enable by adding
  // "JUP" to ROLLING_ASSETS + the resolver's ASSETS after the first E2E run.
  JUP: 0.01,
};

/** Strike display decimals per asset. */
export const STRIKE_DECIMALS: Record<string, number> = {
  SOL: 2,
  BTC: 2,
  ETH: 2,
  JUP: 2,
};

export function roundStrike(asset: RollingAsset, spot: number): number {
  const step = STRIKE_STEP[asset];
  return Math.round(spot / step) * step;
}

export function marketName(asset: RollingAsset, strike: number, endTs: number): string {
  const iso = new Date(endTs * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
  return `${asset} > ${strike.toFixed(STRIKE_DECIMALS[asset])} @ ${iso}`;
}

export function parseMarketName(name: string): {
  asset: RollingAsset;
  strike: number;
  expiryIso: string;
} | null {
  const m = /^([A-Z]{3,4}) > ([0-9.]+) @ (\S+)$/.exec(name);
  if (!m) return null;
  if (!ROLLING_ASSETS.includes(m[1] as RollingAsset)) return null;
  return { asset: m[1] as RollingAsset, strike: Number(m[2]), expiryIso: m[3] };
}

/** Aligned window start for a duration (e.g. 15-min markets start at :00/:15/:30/:45). */
export function windowStart(nowSecs: number, durationSecs: number): number {
  return Math.floor(nowSecs / durationSecs) * durationSecs;
}

export interface ListedMarket {
  marketId: number;
  marketPda: string;
  name: string;
  asset: RollingAsset;
  strike: number;
  endTs: number;
  startTs: number;
  price: number;
  secondsLeft: number;
  expired: boolean;
  resolved: boolean;
  winner: "yes" | "no" | null;
  authority: string;
}

/** Decode a raw MarketAccount into a UI-ready row. `marketId` comes from the PDA derivation. */
export function toListedMarket(
  account: MarketAccount,
  marketPda: string,
  marketId: number,
): ListedMarket | null {
  const name = decodeName(account.name);
  const parsed = parseMarketName(name);
  if (!parsed) return null;
  const st = marketState(account);
  return {
    marketId,
    marketPda,
    name,
    asset: parsed.asset,
    strike: parsed.strike,
    endTs: account.endTs.toNumber(),
    startTs: account.startTs.toNumber(),
    price: st.price,
    secondsLeft: st.secondsLeft,
    expired: st.expired,
    resolved: st.resolved,
    winner: st.winner,
    authority: account.authority.toBase58(),
  };
}

/** StrikePulse markets are the ones our builder authority created. */
export function isStrikePulseMarket(account: MarketAccount, builderPubkey?: string): boolean {
  if (!parseMarketName(decodeName(account.name))) return false;
  if (builderPubkey && !isOursAuthority(account.authority.toBase58(), builderPubkey)) return false;
  return true;
}

/**
 * The current builder authority (public — also in the README). Markets whose
 * authority is a different keypair were created under a previous builder
 * keypair; resolve_market is authority-only, so the keeper can never resolve
 * them — their Hermes price window has also expired. Those are the Legacy
 * markets, not live ones.
 */
export const BUILDER_PUBKEY =
  process.env.NEXT_PUBLIC_BUILDER_PUBKEY ?? "HJKWCM9SNnLrz6WDAt5YZfqpR5ZKFQbdSDCUMuFDJyvW";

/**
 * The strikepulse_pda program's authority PDA (deployed 6 Dec 2026, live on
 * devnet). New 24h markets are created under this authority and resolved via
 * the PDA program (resolve_via_pda) — the keeper never moves a
 * builder-authority market to the PDA.
 */
export const PDA_AUTHORITY = "Dra4HNucn8ZzpTWM3M4Exanrqd9m5kVayjUkFJLEh8Hm";

/** A market is ours when its authority is the builder OR the PDA program. */
export function isOursAuthority(authority: string, builderPubkey: string = BUILDER_PUBKEY): boolean {
  return authority === builderPubkey || authority === PDA_AUTHORITY;
}

/**
 * Split a market list into live, awaiting, legacy (permanently
 * unresolvable) and resolved. The four buckets are a partition: every
 * market lands in exactly one, so live + awaiting + legacy + resolved is
 * always the total — the homepage stats line must add up.
 *
 * A market is legacy only when it is expired AND its authority is neither
 * the current builder nor the PDA. A builder/PDA-authority market that
 * merely expired is NOT legacy (it may still resolve on the next keeper
 * run) — but it is also NOT live any more: it goes in `awaiting`, so the
 * "live" count and the "Live markets" list never show an expired market
 * as if it were still trading. Before this fix, expired-but-ours markets
 * sat in `live` AND were listed again as "expired, awaiting resolution",
 * so the homepage stats double-counted them (e.g. 222 resolved + 42 live
 * + 3 awaiting + 3 legacy = 270 against 267 total, verified live
 * 8 Dec 2026 06:10 WIB).
 */
export function splitMarkets(markets: ListedMarket[]): {
  live: ListedMarket[];
  awaiting: ListedMarket[];
  legacy: ListedMarket[];
  resolved: ListedMarket[];
} {
  const live: ListedMarket[] = [];
  const awaiting: ListedMarket[] = [];
  const legacy: ListedMarket[] = [];
  const resolved: ListedMarket[] = [];
  for (const m of markets) {
    if (m.resolved) {
      resolved.push(m);
      continue;
    }
    if (m.expired && !isOursAuthority(m.authority)) {
      legacy.push(m);
      continue;
    }
    if (m.expired) {
      awaiting.push(m);
      continue;
    }
    live.push(m);
  }
  return { live, awaiting, legacy, resolved };
}

export function durationLabel(secs: number): string {
  if (secs === 900) return "15m";
  if (secs === 3600) return "1h";
  if (secs === 86400) return "24h";
  if (secs < 3600) return `${Math.round(secs / 60)}m`;
  if (secs < 86400) return `${Math.round(secs / 3600)}h`;
  return `${Math.round(secs / 86400)}d`;
}
