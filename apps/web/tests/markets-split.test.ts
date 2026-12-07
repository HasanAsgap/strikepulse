/**
 * Tests for splitMarkets (lib/markets.ts) — the Legacy / Unresolvable group.
 * The 3 Dec-5 SOL markets were created under a previous builder keypair
 * (authority 27i9cz3iPFakoAgUTeMipe38kEzTz7HeST5LigbYWeZj); resolve_market
 * is authority-only, so the keeper can never resolve them. A builder-
 * authority market that merely expired is NOT legacy — the keeper may
 * still resolve it on the next run.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  BUILDER_PUBKEY,
  PDA_AUTHORITY,
  isOursAuthority,
  splitMarkets,
  type ListedMarket,
} from "../src/lib/markets";

function row(
  partial: Partial<ListedMarket> & { marketId: number },
): ListedMarket {
  return {
    marketPda: `pda-${partial.marketId}`,
    name: "SOL > 60.00 @ 2026-12-05T06:31:17Z",
    asset: "SOL",
    strike: 60,
    endTs: 1796452277,
    startTs: 1796365877,
    price: 0.5,
    secondsLeft: 0,
    expired: false,
    resolved: false,
    winner: null,
    authority: BUILDER_PUBKEY,
    ...partial,
  };
}

describe("splitMarkets", () => {
  it("puts the 3 Dec-5 old-authority markets in legacy", () => {
    const old = "27i9cz3iPFakoAgUTeMipe38kEzTz7HeST5LigbYWeZj";
    const markets = [66589970589872, 11380967210551, 79200140811937].map(
      (marketId) => row({ marketId, expired: true, authority: old }),
    );
    const { legacy, live, resolved } = splitMarkets(markets);
    assert.equal(legacy.length, 3);
    assert.equal(live.length, 0);
    assert.equal(resolved.length, 0);
  });

  it("puts a builder-authority expired market in awaiting — not legacy, not live", () => {
    const { legacy, live, awaiting } = splitMarkets([
      row({ marketId: 1, expired: true }),
    ]);
    assert.equal(legacy.length, 0);
    assert.equal(live.length, 0);
    assert.equal(awaiting.length, 1);
  });

  it("puts a PDA-authority expired market in awaiting (it may still resolve via the PDA program)", () => {
    const { legacy, live, awaiting } = splitMarkets([
      row({ marketId: 900001, expired: true, authority: PDA_AUTHORITY }),
    ]);
    assert.equal(legacy.length, 0);
    assert.equal(live.length, 0);
    assert.equal(awaiting.length, 1);
  });

  it("partitions: live + awaiting + legacy + resolved is always the total", () => {
    const old = "27i9cz3iPFakoAgUTeMipe38kEzTz7HeST5LigbYWeZj";
    const markets = [
      row({ marketId: 1, expired: false }),
      row({ marketId: 2, expired: true }),
      row({ marketId: 3, expired: true, authority: PDA_AUTHORITY }),
      row({ marketId: 4, expired: true, authority: old }),
      row({ marketId: 5, resolved: true, winner: "yes" }),
      row({ marketId: 6, resolved: true, winner: "no" }),
    ];
    const { live, awaiting, legacy, resolved } = splitMarkets(markets);
    assert.equal(live.length, 1);
    assert.equal(awaiting.length, 2);
    assert.equal(legacy.length, 1);
    assert.equal(resolved.length, 2);
    assert.equal(
      live.length + awaiting.length + legacy.length + resolved.length,
      markets.length,
    );
  });

  it("isOursAuthority accepts builder and PDA, rejects the old authority", () => {
    assert.equal(isOursAuthority(BUILDER_PUBKEY), true);
    assert.equal(isOursAuthority(PDA_AUTHORITY), true);
    assert.equal(isOursAuthority("27i9cz3iPFakoAgUTeMipe38kEzTz7HeST5LigbYWeZj"), false);
  });

  it("keeps live and resolved markets in their buckets", () => {
    const { live, resolved, legacy } = splitMarkets([
      row({ marketId: 1, expired: false }),
      row({ marketId: 2, resolved: true, winner: "yes" }),
    ]);
    assert.equal(live.length, 1);
    assert.equal(resolved.length, 1);
    assert.equal(legacy.length, 0);
  });
});
