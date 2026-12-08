/**
 * GET/POST /api/actions/trade — StrikePulse Blink (Solana Actions).
 *
 * GET (no params): ActionGetResponse listing the live markets, one action
 *   per market (side + amount are wallet-filled template params).
 * GET ?market=<pda>: ActionGetResponse for that one market (Buy YES / Buy NO).
 * POST ?market=<pda>&side=yes|no&amount=<mUSDC> + JSON body {account}:
 *   builds the REAL unsigned pm-AMM swap transaction (devnet) and returns
 *   {transaction (base64), message} for the wallet to sign. Nothing is
 *   signed or sent here — the wallet does that.
 *
 * Cluster is devnet (see lib/config). No auth: anyone with a wallet can
 * build a trade for a live market; the trade only executes when THEY sign.
 *
 * Ronde 9: error paths never return a blank message — the devnet RPC
 * sometimes fails with an empty error (rate-limited egress), and a wallet
 * showing "" tells the user nothing, so the route says so explicitly.
 *
 * Ronde 11 P0 #2 — CORS: dial.to / Phantom / Solflare / X fetch this route
 * cross-origin, so every response carries BLINK_CORS_HEADERS and OPTIONS
 * answers the preflight with 204. The same headers are set at the edge in
 * next.config.js (for /actions.json and /api/*); the route sets them too so
 * the action responses are correct even if the config layer is bypassed.
 * GET ?market= now reads through withBlinkRpcRetry (primary, primary,
 * fallback, fallback) like the list + POST paths already did.
 */
import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { PublicKey } from "@solana/web3.js";
import {
  BLINK_CORS_HEADERS,
  buildActionsGetResponse,
  buildBlinkSwapTransaction,
  buildMarketActionsResponse,
  fetchLiveBlinkMarkets,
  parseBlinkTradeInput,
  withBlinkRpcRetry,
  type BlinkTradeRequest,
} from "@/lib/blink";
import { getConnection, readOnlyClient } from "@/lib/client";
import { toListedMarket } from "@/lib/markets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Wrap a JSON body with the Blink CORS headers. */
function corsJson(body: unknown, init?: { status?: number }): NextResponse {
  return NextResponse.json(body, {
    status: init?.status,
    headers: BLINK_CORS_HEADERS,
  });
}

/** Preflight for cross-origin Blink clients (dial.to, wallets, X). */
export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: BLINK_CORS_HEADERS });
}

function siteBase(): string {
  const host = headers().get("host");
  const site = process.env.NEXT_PUBLIC_SITE_URL;
  if (site) return site.replace(/\/$/, "");
  if (host) {
    const scheme = host.includes("localhost") || host.includes("127.0.0.1") ? "http" : "https";
    return `${scheme}://${host}`;
  }
  return "https://strikepulse.vercel.app";
}

export async function GET(req: Request) {
  const base = siteBase();
  const params = new URL(req.url).searchParams;
  const marketParam = params.get("market");
  try {
    if (marketParam) {
      let pda: PublicKey;
      try {
        pda = new PublicKey(marketParam);
      } catch {
        return corsJson({ message: "invalid market address" }, { status: 400 });
      }
      // Ronde 11: retry + fallback RPC, like the list path (fetchLiveBlinkMarkets)
      // and POST (buildBlinkSwapTransaction) already do.
      const account = await withBlinkRpcRetry(
        (conn) => readOnlyClient(conn).fetchMarket(pda),
        getConnection(),
      );
      if (!account) {
        return corsJson({ message: "market not found" }, { status: 404 });
      }
      const listed = toListedMarket(account, pda.toBase58(), account.marketId.toNumber());
      if (!listed) {
        return corsJson({ message: "not a StrikePulse market" }, { status: 404 });
      }
      return corsJson(buildMarketActionsResponse(listed, base));
    }
    const live = await fetchLiveBlinkMarkets();
    if (live.length === 0) {
      return corsJson(
        { message: "no live StrikePulse markets right now — check back soon" },
        { status: 404 },
      );
    }
    return corsJson(buildActionsGetResponse(live, base));
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // The devnet RPC sometimes fails with an empty error — never answer
    // with a blank "could not load live markets: ".
    const detail = msg.trim()
      ? msg
      : "the devnet RPC did not answer — try again in a few seconds";
    return corsJson({ message: `could not load live markets: ${detail}` }, { status: 502 });
  }
}

const USER_ERROR = /market not found|not a StrikePulse|expired|resolved|no swaps|no payout|amount|side|account|invalid/i;

export async function POST(req: Request) {
  const params = new URL(req.url).searchParams;
  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }
  const raw: BlinkTradeRequest = {
    account: String(body.account ?? ""),
    market: params.get("market") ?? String(body.market ?? ""),
    side: params.get("side") ?? String(body.side ?? ""),
    amount: params.get("amount") ?? String(body.amount ?? ""),
  };
  const parsed = parseBlinkTradeInput(raw);
  if (!parsed.ok) {
    return corsJson({ message: parsed.error }, { status: 400 });
  }
  try {
    const result = await buildBlinkSwapTransaction(parsed.value);
    return corsJson({
      transaction: result.transaction,
      message: result.message,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // Same empty-error guard as GET: a wallet showing "" is useless.
    // No funds moved — building the transaction never signs or sends.
    const friendly = msg.trim()
      ? msg
      : "could not build the swap right now — the devnet RPC did not answer (no funds moved; try again in a few seconds)";
    const status = USER_ERROR.test(msg) ? 400 : 502;
    return corsJson({ message: friendly }, { status });
  }
}
