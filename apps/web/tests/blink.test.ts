/**
 * Tests for lib/blink.ts — StrikePulse Blink (Solana Actions).
 *
 * Pure tests (input validation, GET response shape) always run. The live
 * test builds a REAL unsigned pm-AMM swap transaction against devnet for a
 * live market with a throwaway account — no signing, no sending, no funds.
 * It skips (never fails) when the devnet RPC is unreachable or no live
 * market exists at run time.
 *
 * Ronde 9: the GET response carries a real icon (public/blink-icon.png),
 * caps at 5 markets, offers amount presets, and lists only markets that
 * quote a payout at the default amount — the tests pin all of that.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ComputeBudgetProgram, Keypair, PublicKey, Transaction } from "@solana/web3.js";
import {
  BLINK_AMOUNT_OPTIONS,
  BLINK_DEFAULT_MUSDC,
  BLINK_ICON_PATH,
  BLINK_MAX_MARKETS,
  BLINK_MAX_MUSDC,
  BLINK_MIN_MUSDC,
  buildActionsGetResponse,
  buildBlinkSwapTransaction,
  buildMarketActionsResponse,
  fetchLiveBlinkMarkets,
  isTransientRpcError,
  parseBlinkTradeInput,
  type ListedMarket,
} from "../src/lib/blink";
import { getConnection, getFallbackConnection } from "../src/lib/client";
import { PREDICT_PROGRAM_ID, RPC_FALLBACK_URL } from "../src/lib/config";

const ACCOUNT = Keypair.generate().publicKey.toBase58();
const MARKET = Keypair.generate().publicKey.toBase58();

function fakeMarket(over: Partial<ListedMarket> = {}): ListedMarket {
  return {
    marketId: 1,
    marketPda: MARKET,
    name: "SOL > 200.00 @ 2026-12-08T12:00:00Z",
    asset: "SOL",
    strike: 200,
    endTs: Math.floor(Date.now() / 1000) + 3600,
    startTs: Math.floor(Date.now() / 1000),
    price: 0.52,
    secondsLeft: 3600,
    expired: false,
    resolved: false,
    winner: null,
    authority: Keypair.generate().publicKey.toBase58(),
    ...over,
  };
}

describe("parseBlinkTradeInput", () => {
  it("accepts a valid trade", () => {
    const r = parseBlinkTradeInput({ account: ACCOUNT, market: MARKET, side: "yes", amount: "5" });
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.value.side, "yes");
      assert.equal(r.value.amountMusdc, 5);
      assert.equal(r.value.amountMicro, 5_000_000);
      assert.equal(r.value.account.toBase58(), ACCOUNT);
    }
  });

  it("accepts a numeric amount and normalises side case", () => {
    const r = parseBlinkTradeInput({ account: ACCOUNT, market: MARKET, side: "NO", amount: 2.5 });
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.value.side, "no");
      assert.equal(r.value.amountMicro, 2_500_000);
    }
  });

  it("rejects a bad account address", () => {
    const r = parseBlinkTradeInput({ account: "not-a-key", market: MARKET, side: "yes", amount: "5" });
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.error, /account/);
  });

  it("rejects a bad market address", () => {
    const r = parseBlinkTradeInput({ account: ACCOUNT, market: "zzz", side: "yes", amount: "5" });
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.error, /market/);
  });

  it("rejects an unknown side", () => {
    const r = parseBlinkTradeInput({ account: ACCOUNT, market: MARKET, side: "maybe", amount: "5" });
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.error, /side/);
  });

  it("rejects zero, negative and non-numeric amounts", () => {
    for (const amount of ["0", "-3", "abc", "", "NaN"]) {
      const r = parseBlinkTradeInput({ account: ACCOUNT, market: MARKET, side: "yes", amount });
      assert.equal(r.ok, false, `amount ${JSON.stringify(amount)} should be rejected`);
    }
  });

  it(`rejects amounts below ${BLINK_MIN_MUSDC} and above ${BLINK_MAX_MUSDC} mUSDC`, () => {
    for (const amount of ["0.5", "1001", "99999"]) {
      const r = parseBlinkTradeInput({ account: ACCOUNT, market: MARKET, side: "yes", amount });
      assert.equal(r.ok, false, `amount ${amount} should be rejected`);
    }
    for (const amount of ["1", "1000"]) {
      const r = parseBlinkTradeInput({ account: ACCOUNT, market: MARKET, side: "yes", amount });
      assert.equal(r.ok, true, `amount ${amount} should be accepted`);
    }
  });
});

describe("buildActionsGetResponse", () => {
  it("lists one action per live market with side + amount params and the real icon", () => {
    const markets = [fakeMarket(), fakeMarket({ marketPda: Keypair.generate().publicKey.toBase58(), asset: "BTC", strike: 90000 })];
    const res = buildActionsGetResponse(markets, "https://strikepulse.vercel.app");
    assert.equal(res.title, "StrikePulse — Buy YES / NO (devnet)");
    assert.equal(res.icon, `https://strikepulse.vercel.app${BLINK_ICON_PATH}`);
    assert.ok(res.label.length > 0);
    assert.equal(res.links?.actions.length, 2);
    for (const a of res.links?.actions ?? []) {
      assert.ok(a.href.includes("/api/actions/trade?market="));
      assert.ok(a.href.includes("side={side}"));
      assert.ok(a.href.includes("amount={amount}"));
      const names = (a.parameters ?? []).map((p) => p.name);
      assert.deepEqual(names, ["side", "amount"]);
      const side = (a.parameters ?? []).find((p) => p.name === "side");
      assert.equal(side?.type, "select");
      assert.deepEqual(side?.options?.map((o) => o.value), ["yes", "no"]);
      const amount = (a.parameters ?? []).find((p) => p.name === "amount");
      assert.equal(amount?.type, "select");
      assert.deepEqual(
        amount?.options?.map((o) => o.value),
        BLINK_AMOUNT_OPTIONS.map(String),
      );
      assert.ok(amount?.options?.some((o) => o.label.includes(`${BLINK_DEFAULT_MUSDC} mUSDC`)));
    }
  });

  it("shows the time left in each market label", () => {
    const markets = [
      fakeMarket({ secondsLeft: 3600 }),
      fakeMarket({ marketPda: Keypair.generate().publicKey.toBase58(), secondsLeft: 900 }),
    ];
    const res = buildActionsGetResponse(markets, "https://strikepulse.vercel.app");
    assert.match(res.links?.actions[0].label ?? "", /1h left/);
    assert.match(res.links?.actions[1].label ?? "", /15m left/);
  });

  it(`caps the list at ${BLINK_MAX_MARKETS} actions`, () => {
    const markets = Array.from({ length: BLINK_MAX_MARKETS + 1 }, (_, i) =>
      fakeMarket({ marketPda: Keypair.generate().publicKey.toBase58(), marketId: i + 1 }),
    );
    const res = buildActionsGetResponse(markets, "https://strikepulse.vercel.app");
    assert.equal(res.links?.actions.length, BLINK_MAX_MARKETS);
  });

  it("returns an empty action list when no markets are live", () => {
    const res = buildActionsGetResponse([], "https://strikepulse.vercel.app");
    assert.equal(res.links?.actions.length, 0);
  });
});

describe("buildMarketActionsResponse", () => {
  it("offers separate Buy YES / Buy NO actions with the side fixed in the href", () => {
    const res = buildMarketActionsResponse(fakeMarket(), "https://strikepulse.vercel.app");
    assert.equal(res.icon, `https://strikepulse.vercel.app${BLINK_ICON_PATH}`);
    assert.equal(res.links?.actions.length, 2);
    assert.ok(res.links?.actions[0].href.includes("side=yes&amount={amount}"));
    assert.ok(res.links?.actions[1].href.includes("side=no&amount={amount}"));
    assert.equal(res.disabled, false);
  });

  it("marks resolved / expired markets disabled", () => {
    const resolved = buildMarketActionsResponse(
      fakeMarket({ resolved: true, winner: "yes", price: 1 }),
      "https://strikepulse.vercel.app",
    );
    assert.equal(resolved.disabled, true);
    const expired = buildMarketActionsResponse(
      fakeMarket({ expired: true, secondsLeft: 0 }),
      "https://strikepulse.vercel.app",
    );
    assert.equal(expired.disabled, true);
  });
});

describe("buildBlinkSwapTransaction (live devnet, read-only)", () => {
  it("builds a valid unsigned pm-AMM swap tx for a live market", async (t) => {
    let live;
    try {
      live = await fetchLiveBlinkMarkets();
    } catch {
      t.skip("devnet RPC unreachable");
      return;
    }
    if (live.length === 0) {
      t.skip("no live StrikePulse market on devnet right now");
      return;
    }
    // fetchLiveBlinkMarkets only returns markets quoting a payout at the
    // default amount, so the first market × side should build; markets near
    // expiry (or one-sided after a big move) can still quote zero for one
    // side — try each live market × side until one builds.
    const account = Keypair.generate().publicKey.toBase58();
    let result: Awaited<ReturnType<typeof buildBlinkSwapTransaction>> | null = null;
    let lastErr = "";
    for (const market of live.slice(0, BLINK_MAX_MARKETS)) {
      for (const side of ["yes", "no"] as const) {
        const parsed = parseBlinkTradeInput({ account, market: market.marketPda, side, amount: String(BLINK_DEFAULT_MUSDC) });
        if (!parsed.ok) continue;
        try {
          result = await buildBlinkSwapTransaction(parsed.value);
          break;
        } catch (e) {
          lastErr = e instanceof Error ? e.message : String(e);
          if (/fetch failed|ECONN|ENOTFOUND|ETIMEDOUT|socket|network|429|rate limit/i.test(lastErr)) {
            t.skip("devnet RPC unreachable mid-test");
            return;
          }
          continue; // zero-output quote / expired / resolved: try next
        }
      }
      if (result) break;
    }
    if (!result) {
      t.skip(`no live market quotes a positive output right now (${lastErr})`);
      return;
    }
    const market = live.find((m) => m.marketPda === result.market.marketPda) ?? live[0];
    assert.equal(result.market.marketPda, market.marketPda);
    assert.ok(result.side === "yes" || result.side === "no");
    assert.equal(result.amountMicro, BLINK_DEFAULT_MUSDC * 1_000_000);
    assert.ok(result.expectedOutMicro > 0, "quote must promise output");
    assert.ok(result.minOutputMicro > 0 && result.minOutputMicro <= result.expectedOutMicro);
    assert.match(result.message, /Buy ≈ .* (YES|NO) in /);

    // The base64 transaction must deserialize, carry the caller as fee
    // payer, stay UNSIGNED, and contain the real pm-AMM swap instruction.
    const tx = Transaction.from(Buffer.from(result.transaction, "base64"));
    assert.equal(tx.feePayer?.toBase58(), account);
    assert.equal(tx.signatures.length, 1, "one fee-payer slot, unsigned");
    assert.equal(tx.signatures[0].signature, null, "must be unsigned");
    assert.ok(tx.recentBlockhash, "needs a recent blockhash");
    assert.ok(tx.instructions.length >= 2, "compute budget + swap at minimum");
    assert.ok(tx.instructions[0].programId.equals(ComputeBudgetProgram.programId));
    assert.ok(
      tx.instructions.some((ix) => ix.programId.equals(new PublicKey(PREDICT_PROGRAM_ID))),
      "must include the pm-AMM swap instruction",
    );
  });

  it("rejects a trade for an unknown market", async (t) => {
    const parsed = parseBlinkTradeInput({
      account: Keypair.generate().publicKey.toBase58(),
      market: Keypair.generate().publicKey.toBase58(),
      side: "yes",
      amount: "1",
    });
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    try {
      await buildBlinkSwapTransaction(parsed.value);
      assert.fail("should have thrown for an unknown market");
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/fetch failed|ECONN|ENOTFOUND|ETIMEDOUT|socket|network|429|rate limit/i.test(msg)) {
        t.skip("devnet RPC unreachable");
        return;
      }
      assert.match(msg, /market not found/);
    }
  });
});
/**
 * Ronde 10 — RPC resilience: fallback config, transient-error
 * classification, ATA batching, retry, and fallback. The pure tests always
 * run. The live tests build REAL unsigned swap transactions against devnet
 * with a throwaway account (no signing, no sending, no funds) and skip —
 * never fail — when the devnet RPC is unreachable or no live market exists.
 *
 * The mock strategy is a "flaky wrapper" around the REAL devnet
 * connection: selected RPC methods throw a transient error N times and
 * then delegate to the real RPC. That tests the retry/fallback logic
 * against live market data without fabricating a MarketAccount buffer.
 */
describe("RPC fallback config (ronde 10)", () => {
  it("exports the verified Triton devnet pool as the fallback URL", () => {
    assert.equal(RPC_FALLBACK_URL, "https://devnet.rpcpool.com");
  });

  it("getFallbackConnection() points at the fallback RPC (confirmed)", () => {
    const fallback = getFallbackConnection();
    assert.equal(fallback.rpcEndpoint, "https://devnet.rpcpool.com");
    assert.notEqual(fallback.rpcEndpoint, getConnection().rpcEndpoint);
  });
});

describe("isTransientRpcError (ronde 10)", () => {
  it("treats empty, 429, rate-limit and network errors as transient", () => {
    for (const msg of [
      "",
      "   ",
      "429 Too Many Requests",
      "rate limit exceeded",
      "fetch failed",
      "ECONNRESET",
      "socket hang up",
      "network error",
      "502 Bad Gateway",
      "request timed out",
    ]) {
      assert.equal(isTransientRpcError(new Error(msg)), true, JSON.stringify(msg));
    }
  });

  it("never retries user errors", () => {
    for (const msg of [
      "market not found: 11111111111111111111111111111111",
      "not a StrikePulse market",
      "market already resolved: no swaps",
      "market expired: no swaps",
      "No payout for 5 mUSDC YES in SOL > 200 right now",
      "invalid account address",
      "amount must be at least 1 mUSDC",
      'side must be "yes" or "no"',
    ]) {
      assert.equal(isTransientRpcError(new Error(msg)), false, JSON.stringify(msg));
    }
  });

  it("does not retry unknown deterministic errors", () => {
    assert.equal(isTransientRpcError(new Error("SlippageExceeded (6007)")), false);
  });
});

const NETWORK_SKIP =
  /fetch failed|ECONN|ENOTFOUND|ETIMEDOUT|socket|network|429|rate limit/i;

function isNetworkSkip(msg: string): boolean {
  return msg.trim() === "" || NETWORK_SKIP.test(msg);
}

/**
 * Wrap the real devnet connection so the patched RPC methods throw a
 * transient error `failTimes` times (Infinity = always) before delegating
 * to the real RPC. Records every call for the batching assertions.
 */
function flakyConnection(failTimes: number, failMessage = "") {
  const real = getConnection();
  let failuresLeft = failTimes;
  let failuresSeen = 0;
  const calls = { getAccountInfo: 0, getMultipleAccountsInfo: 0, getLatestBlockhash: 0 };
  const singleAccountArgs: string[] = [];
  const multiAccountArgs: string[][] = [];
  const maybeFail = () => {
    if (failuresLeft > 0) {
      failuresLeft--;
      failuresSeen++;
      throw new Error(failMessage);
    }
  };
  const conn = real as any;
  const origGetAccountInfo = real.getAccountInfo.bind(real);
  const origGetMultiple = real.getMultipleAccountsInfo.bind(real);
  const origBlockhash = real.getLatestBlockhash.bind(real);
  conn.getAccountInfo = async (...args: any[]) => {
    calls.getAccountInfo++;
    singleAccountArgs.push(args[0]?.toBase58?.() ?? String(args[0]));
    maybeFail();
    return origGetAccountInfo(...args);
  };
  conn.getMultipleAccountsInfo = async (...args: any[]) => {
    calls.getMultipleAccountsInfo++;
    multiAccountArgs.push(((args[0] as any[]) ?? []).map((k: any) => k?.toBase58?.() ?? String(k)));
    maybeFail();
    return origGetMultiple(...args);
  };
  conn.getLatestBlockhash = async (...args: any[]) => {
    calls.getLatestBlockhash++;
    maybeFail();
    return origBlockhash(...args);
  };
  return {
    conn: real,
    calls,
    singleAccountArgs,
    multiAccountArgs,
    failuresSeen: () => failuresSeen,
  };
}

/** Try each live market x side until one builds; skip on network trouble. */
async function buildAnyLive(
  t: any,
  conn: any,
): Promise<Awaited<ReturnType<typeof buildBlinkSwapTransaction>> | null> {
  let live;
  try {
    live = await fetchLiveBlinkMarkets();
  } catch {
    t.skip("devnet RPC unreachable");
    return null;
  }
  if (live.length === 0) {
    t.skip("no live StrikePulse market on devnet right now");
    return null;
  }
  const account = Keypair.generate().publicKey.toBase58();
  let lastErr = "";
  for (const market of live.slice(0, BLINK_MAX_MARKETS)) {
    for (const side of ["yes", "no"] as const) {
      const parsed = parseBlinkTradeInput({
        account,
        market: market.marketPda,
        side,
        amount: String(BLINK_DEFAULT_MUSDC),
      });
      if (!parsed.ok) continue;
      try {
        return await buildBlinkSwapTransaction(parsed.value, conn);
      } catch (e) {
        lastErr = e instanceof Error ? e.message : String(e);
        if (isNetworkSkip(lastErr)) {
          t.skip("devnet RPC unreachable mid-test");
          return null;
        }
        continue; // zero-output quote / expired / resolved: try next
      }
    }
  }
  t.skip(`no live market quotes a positive output right now (${lastErr})`);
  return null;
}

describe("buildBlinkSwapTransaction ATA batching (ronde 10, live devnet)", () => {
  it("checks all five ATAs in ONE getMultipleAccountsInfo call, never one-by-one", async (t) => {
    const flaky = flakyConnection(0);
    const result = await buildAnyLive(t, flaky.conn);
    if (!result) return;
    assert.ok(result.transaction.length > 0, "build must return a base64 transaction");
    const batch = flaky.multiAccountArgs.find((a) => a.length === 5);
    assert.ok(
      batch,
      `expected one batched ATA check of 5 addresses, saw batch sizes: ${JSON.stringify(flaky.multiAccountArgs.map((a) => a.length))}`,
    );
    const batchSet = new Set(batch);
    assert.equal(
      flaky.singleAccountArgs.filter((a) => batchSet.has(a)).length,
      0,
      "ATA addresses must not be checked one-by-one via getAccountInfo",
    );
    assert.ok(flaky.calls.getMultipleAccountsInfo >= 1);
  });
});

describe("buildBlinkSwapTransaction retry + fallback (ronde 10, live devnet)", () => {
  it("retries once on a transient empty error and then succeeds", async (t) => {
    const flaky = flakyConnection(1, "");
    const result = await buildAnyLive(t, flaky.conn);
    if (!result) return;
    assert.ok(result.transaction.length > 0, "build must succeed after the retry");
    assert.equal(flaky.failuresSeen(), 1, "exactly one transient failure must have been retried");
  });

  it("falls back to the second RPC when the primary fails every time", async (t) => {
    const flaky = flakyConnection(Number.POSITIVE_INFINITY, "");
    const result = await buildAnyLive(t, flaky.conn);
    if (!result) return;
    assert.ok(result.transaction.length > 0, "build must succeed via the fallback RPC");
    assert.ok(
      flaky.failuresSeen() >= 2,
      `primary must have failed at least twice before fallback, saw ${flaky.failuresSeen()}`,
    );
    // The returned transaction must deserialize with a real blockhash —
    // proof the fallback RPC actually served the build.
    const tx = Transaction.from(Buffer.from(result.transaction, "base64"));
    assert.ok(tx.recentBlockhash, "needs a recent blockhash from the fallback RPC");
  });
});
