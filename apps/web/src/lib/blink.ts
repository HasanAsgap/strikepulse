/**
 * StrikePulse Blink (Solana Actions) — buy YES/NO in a live market from any
 * Solana wallet (Phantom / Solflare) as a Blink card.
 *
 * One real action, no mocks: POST builds an UNSIGNED pm-AMM swap transaction
 * (devnet) with the caller's account as fee payer — the exact same
 * instructions `client.send.swap` sends from TradePanel (compute-budget
 * pre-instruction, ATA creation pre-instructions for YES/NO/collateral +
 * protocol-DAO + market-creator fee ATAs, then the swap instruction) — but
 * assembled, NOT signed and NOT sent. The wallet signs it, so the trade is a
 * genuine on-chain swap the moment the user approves the Blink.
 *
 * No new dependencies: @solana/web3.js + @solana/spl-token + @pm-amm/sdk
 * only. The @solana/actions package is intentionally NOT used.
 *
 * Spec: https://solana.com/docs/advanced/actions (ActionGetResponse /
 * ActionPostResponse). The GET response lists the live markets; each action
 * href carries `{side}` and `{amount}` template params the wallet fills in.
 *
 * Ronde 9 polish: a real icon (`public/blink-icon.png`, no longer the
 * 404-ing favicon.ico), up to 5 live markets (was 3) — and only markets
 * that actually quote a payout at the default amount are listed — plus
 * amount presets and a friendly no-payout error instead of a raw throw.
 *
 * Ronde 10 RPC resilience: POST used to make ~8 sequential RPC calls to
 * api.devnet.solana.com and any transient rate-limit (often an EMPTY error)
 * failed the whole trade with a 502. Now (a) the five ATA existence checks
 * are ONE batched getMultipleAccountsInfo call, and (b) every RPC-dependent
 * step retries up to 4x — attempts 1–2 on the primary RPC, attempts 3–4 on
 * the fallback RPC (devnet.rpcpool.com, Triton public pool, verified keyless
 * 8 Des 2026) — retrying ONLY transient errors. Building a transaction is
 * idempotent (nothing is signed or sent), so retrying is safe. User errors
 * (unknown / non-StrikePulse / expired / resolved market, no payout, bad
 * input) are never retried.
 */

import {
  ComputeBudgetProgram,
  Connection,
  PublicKey,
  Transaction,
  type TransactionInstruction,
} from "@solana/web3.js";
import {
  createAssociatedTokenAccountInstruction,
  getAssociatedTokenAddress,
} from "@solana/spl-token";
import { PROTOCOL_DAO, type MarketAccount, type SwapDirection } from "@pm-amm/sdk";
import { getConnection, getFallbackConnection, readOnlyClient } from "./client";
import { CLUSTER, RPC_FALLBACK_URL } from "./config";
import {
  isStrikePulseMarket,
  toListedMarket,
  type ListedMarket,
} from "./markets";
import { marketState, minOutput, quoteSwap } from "./pm-amm-helpers";

/** Human mUSDC per Blink trade: 1–1000 (TradePanel default is 5). */
export const BLINK_MIN_MUSDC = 1;
export const BLINK_MAX_MUSDC = 1000;
export const BLINK_DEFAULT_MUSDC = 5;
/** Quick-pick amounts offered in the Blink card (POST still accepts any 1–1000). */
export const BLINK_AMOUNT_OPTIONS = [1, 5, 10, 25, 50, 100];
/** How many live markets the GET response advertises. */
export const BLINK_MAX_MARKETS = 5;
/** Icon served from the site itself — a real file, never the (missing) favicon. */
export const BLINK_ICON_PATH = "/blink-icon.png";
/** Raw 6-dp micro-units per 1 mUSDC. */
export const MICRO = 1_000_000;
/** CU.HEAVY in @pm-amm/sdk — the same compute budget send.swap uses. */
export const HEAVY_COMPUTE_UNITS = 1_400_000;
/** Max attempts for an RPC-dependent Blink build/list (2× primary, 2× fallback). */
export const BLINK_RPC_MAX_ATTEMPTS = 4;

/**
 * Ronde 11 P0 #2 — CORS headers every Blink response must carry, so
 * cross-origin clients (dial.to, Phantom, Solflare, X) pass the preflight
 * and can read the action. Mirrored in next.config.js (edge layer) — keep
 * the two in sync. `*` origin is correct here: the action is public, the
 * wallet signs, and this route never reads cookies or auth.
 */
export const BLINK_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, X-Action-Version, X-Blockchain-Ids, Solana-Client, Accept, Accept-Encoding, Accept-Language",
  "Access-Control-Expose-Headers": "X-Action-Version, X-Blockchain-Ids",
  "Access-Control-Max-Age": "86400",
  "X-Action-Version": "2.1.1",
  // Solana devnet chain id — the demo cluster (see lib/config).
  "X-Blockchain-Ids": "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1",
};

// ---- Ronde 10: transient-error classification + retry with fallback --------

/**
 * User errors — deterministic, never worth a retry. Checked FIRST so a
 * message that happens to contain a transient-looking word (e.g. an amount
 * error mentioning "network") still fails fast.
 */
const BLINK_USER_ERROR =
  /market not found|not a StrikePulse market|market already resolved|market expired|no swaps|no payout|invalid|amount must|side must|account/i;

/** Transient RPC failure signatures: rate-limit / network / empty error. */
const BLINK_TRANSIENT_ERROR =
  /429|rate.?limit|too many requests|fetch failed|ECONN|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|EPIPE|socket hang up|network|timeout|timed out|502|503|504|failed to (get|fetch)|rpc request|blockhash not found|node is behind/i;

/**
 * True only for transient RPC failures that a retry (possibly on the
 * fallback RPC) can fix. The devnet RPC's rate-limit often surfaces as an
 * EMPTY error message — that counts as transient. Everything else
 * (user errors, program errors, unknown deterministic failures) is false.
 */
export function isTransientRpcError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? "");
  if (BLINK_USER_ERROR.test(msg)) return false;
  if (msg.trim() === "") return true;
  return BLINK_TRANSIENT_ERROR.test(msg);
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Run an RPC-dependent step with retry + fallback. Attempts 1–2 use the
 * primary connection (backoff ~500ms then ~1000ms), attempts 3–4 use the
 * fallback RPC (same backoff). Only transient errors are retried; a user
 * error throws immediately. The step must be idempotent — Blink builds and
 * market lists only read and assemble, never sign or send.
 *
 * Exported (ronde 11) so the route can wrap the single-market GET read
 * (?market=) in the same retry — the list + POST paths already use it
 * internally via fetchLiveBlinkMarkets / buildBlinkSwapTransaction.
 */
export async function withBlinkRpcRetry<T>(
  fn: (conn: Connection) => Promise<T>,
  primary: Connection,
): Promise<T> {
  // A caller-passed connection pointing at the fallback already has nowhere
  // to fall back to — retry on it alone.
  const fallback =
    primary.rpcEndpoint === RPC_FALLBACK_URL ? primary : getFallbackConnection();
  const attempts: Connection[] = [primary, primary, fallback, fallback];
  const backoffsMs = [0, 500, 1000, 1000];
  let lastError: unknown = new Error("Blink RPC retry exhausted without an attempt");
  for (let i = 0; i < attempts.length; i++) {
    if (i > 0) await sleep(backoffsMs[i]);
    try {
      return await fn(attempts[i]);
    } catch (e) {
      lastError = e;
      if (!isTransientRpcError(e)) throw e;
      if (i === attempts.length - 1) throw e;
    }
  }
  throw lastError;
}

export type BlinkSide = "yes" | "no";

/** Raw trade request: query params (preferred) or POST body fields. */
export interface BlinkTradeRequest {
  account: string;
  market: string;
  side: string;
  amount: string | number;
}

export interface BlinkTradeParsed {
  account: PublicKey;
  market: PublicKey;
  side: BlinkSide;
  amountMusdc: number;
  amountMicro: number;
}

/**
 * Validate a Blink trade request. Pure — no RPC. Returns the first problem
 * found so the route can answer 400 with a human-readable message.
 */
export function parseBlinkTradeInput(
  raw: BlinkTradeRequest,
): { ok: true; value: BlinkTradeParsed } | { ok: false; error: string } {
  let account: PublicKey;
  try {
    account = new PublicKey(raw.account);
  } catch {
    return { ok: false, error: "invalid account address" };
  }
  let market: PublicKey;
  try {
    market = new PublicKey(raw.market);
  } catch {
    return { ok: false, error: "invalid market address" };
  }
  const side = String(raw.side ?? "").toLowerCase();
  if (side !== "yes" && side !== "no") {
    return { ok: false, error: 'side must be "yes" or "no"' };
  }
  const amountMusdc = Number(raw.amount);
  if (!Number.isFinite(amountMusdc) || amountMusdc <= 0) {
    return { ok: false, error: "amount must be a positive number (mUSDC)" };
  }
  if (amountMusdc < BLINK_MIN_MUSDC) {
    return { ok: false, error: `amount must be at least ${BLINK_MIN_MUSDC} mUSDC` };
  }
  if (amountMusdc > BLINK_MAX_MUSDC) {
    return { ok: false, error: `amount must be at most ${BLINK_MAX_MUSDC} mUSDC` };
  }
  const amountMicro = Math.round(amountMusdc * MICRO);
  if (amountMicro <= 0) {
    return { ok: false, error: "amount is too small" };
  }
  return { ok: true, value: { account, market, side, amountMusdc, amountMicro } };
}

/**
 * Live StrikePulse markets (unresolved, unexpired), soonest-expiring first.
 * Same chain read + filter as GET /api/markets, plus one Blink-only guard:
 * the default 5 mUSDC must quote a positive payout on at least one side.
 * quoteSwap is pure math on the already-fetched account (no extra RPC) and
 * throws on resolved/expired markets, so a market that cannot be traded
 * never reaches a wallet's Blink card in the first place.
 * Ronde 10: the fetchAllMarkets read retries with fallback like POST does.
 */
export async function fetchLiveBlinkMarkets(
  connection?: Connection,
): Promise<ListedMarket[]> {
  const primary = connection ?? getConnection();
  return withBlinkRpcRetry(async (conn) => {
    const client = readOnlyClient(conn);
    const all = await client.fetchAllMarkets(443);
    const builder = process.env.NEXT_PUBLIC_BUILDER_PUBKEY ?? "";
    const defaultMicro = BLINK_DEFAULT_MUSDC * MICRO;
    const quotesAtDefault = (account: MarketAccount): boolean => {
      try {
        return (
          quoteSwap(account, "usdcToYes", defaultMicro).out > 0 ||
          quoteSwap(account, "usdcToNo", defaultMicro).out > 0
        );
      } catch {
        return false;
      }
    };
    return all
      .filter(({ account }) => isStrikePulseMarket(account, builder || undefined))
      .filter(({ account }) => quotesAtDefault(account))
      .map(({ publicKey, account }) =>
        toListedMarket(account, publicKey.toBase58(), account.marketId.toNumber()),
      )
      .filter((m): m is ListedMarket => m !== null)
      .filter((m) => !m.resolved && !m.expired)
      // A market minutes from expiry quotes ~0 (lEff collapses) — a Blink
      // offering it would only 400 on POST. List markets with real time left.
      .filter((m) => m.secondsLeft > 120)
      .sort((a, b) => a.endTs - b.endTs);
  }, primary);
}

export interface BlinkSwapResult {
  /** Unsigned transaction, base64 — the wallet signs and sends it. */
  transaction: string;
  market: ListedMarket;
  side: BlinkSide;
  amountMicro: number;
  expectedOutMicro: number;
  minOutputMicro: number;
  message: string;
}

/**
 * Build the real unsigned pm-AMM swap transaction for a Blink POST.
 *
 * Mirrors `send.swap` exactly (same pre-instructions, same compute budget,
 * same quote/minOutput math) except nothing is signed or sent: fee payer is
 * the caller's account and the serialized transaction is returned for the
 * wallet to sign. Throws on unknown / non-StrikePulse / expired / resolved
 * markets — those are user errors the route answers with 400.
 *
 * Ronde 10: the whole build retries up to BLINK_RPC_MAX_ATTEMPTS times
 * (primary, primary, fallback, fallback) on transient RPC errors only.
 * Building is idempotent, so retrying is safe.
 */
export async function buildBlinkSwapTransaction(
  input: BlinkTradeParsed,
  connection?: Connection,
): Promise<BlinkSwapResult> {
  const primary = connection ?? getConnection();
  return withBlinkRpcRetry((conn) => buildBlinkSwapAttempt(input, conn), primary);
}

async function buildBlinkSwapAttempt(
  input: BlinkTradeParsed,
  conn: Connection,
): Promise<BlinkSwapResult> {
  const client = readOnlyClient(conn);
  const marketPda = input.market;
  const signer = input.account;

  const m = await client.fetchMarket(marketPda);
  if (!m) throw new Error(`market not found: ${marketPda.toBase58()}`);
  const listed = toListedMarket(m, marketPda.toBase58(), m.marketId.toNumber());
  if (!listed) throw new Error("not a StrikePulse market");
  const st = marketState(m);
  if (st.resolved) throw new Error("market already resolved: no swaps");
  if (st.expired) throw new Error("market expired: no swaps");

  const direction: SwapDirection = input.side === "yes" ? "usdcToYes" : "usdcToNo";
  const quote = quoteSwap(m, direction, input.amountMicro);
  // A swap that promises zero output must never reach a wallet to sign.
  // Say plainly what happened and what to try instead — wallets show this
  // message verbatim, so a raw "quote promises no output" is not enough.
  if (quote.out <= 0) {
    throw new Error(
      `No payout for ${input.amountMusdc} mUSDC ${input.side.toUpperCase()} in ` +
        `${listed.asset} > ${listed.strike} right now — this market is nearly expired or ` +
        `one-sided. Try a larger amount, the other side, or another live market.`,
    );
  }
  const minOut = minOutput(quote);

  // Pre-instructions, exactly like send.swap: create the signer's YES / NO /
  // collateral ATAs when missing, plus the protocol-DAO and market-creator
  // fee ATAs (off-curve owners) when missing.
  // Ronde 10: ONE batched getMultipleAccountsInfo for all five ATAs instead
  // of five sequential getAccountInfo calls — fewer RPC round-trips, fewer
  // chances for a transient rate-limit to kill the trade.
  const pre: TransactionInstruction[] = [];
  const collateralMint = m.collateralMint;
  const ataTargets: { owner: PublicKey; mint: PublicKey; allowOwnerOffCurve: boolean }[] = [
    { owner: signer, mint: client.yesMint(marketPda), allowOwnerOffCurve: false },
    { owner: signer, mint: client.noMint(marketPda), allowOwnerOffCurve: false },
    { owner: signer, mint: collateralMint, allowOwnerOffCurve: false },
    { owner: PROTOCOL_DAO, mint: collateralMint, allowOwnerOffCurve: true },
  ];
  if (!m.authority.equals(signer)) {
    ataTargets.push({ owner: m.authority, mint: collateralMint, allowOwnerOffCurve: true });
  }
  const ataAddresses = await Promise.all(
    ataTargets.map((t) => getAssociatedTokenAddress(t.mint, t.owner, t.allowOwnerOffCurve)),
  );
  // Dedupe by address: when the signer IS the market authority, the
  // authority collateral ATA is the signer's own collateral ATA.
  const seenAta = new Set<string>();
  const uniqTargets: { ata: PublicKey; owner: PublicKey; mint: PublicKey }[] = [];
  ataTargets.forEach((t, i) => {
    const key = ataAddresses[i].toBase58();
    if (seenAta.has(key)) return;
    seenAta.add(key);
    uniqTargets.push({ ata: ataAddresses[i], owner: t.owner, mint: t.mint });
  });
  const ataInfos = await conn.getMultipleAccountsInfo(
    uniqTargets.map((t) => t.ata),
    "confirmed",
  );
  ataInfos.forEach((info, i) => {
    if (!info) {
      pre.push(
        createAssociatedTokenAccountInstruction(
          signer,
          uniqTargets[i].ata,
          uniqTargets[i].owner,
          uniqTargets[i].mint,
        ),
      );
    }
  });

  const swapIx = await client.ix.swap({
    signer,
    market: marketPda,
    direction,
    amountIn: input.amountMicro,
    minOutput: minOut,
    creatorAuthority: m.authority,
    collateralMint,
  });

  const tx = new Transaction().add(
    ComputeBudgetProgram.setComputeUnitLimit({ units: HEAVY_COMPUTE_UNITS }),
    ...pre,
    swapIx,
  );
  tx.feePayer = signer;
  tx.recentBlockhash = (await conn.getLatestBlockhash()).blockhash;
  const transaction = tx
    .serialize({ requireAllSignatures: false, verifySignatures: false })
    .toString("base64");

  const message =
    `Buy ≈ ${(quote.out / MICRO).toFixed(2)} ${input.side.toUpperCase()} in ` +
    `${listed.asset} > ${listed.strike} for ${input.amountMusdc} mUSDC ` +
    `(${CLUSTER}, pm-AMM — max loss is your stake)`;
  return {
    transaction,
    market: listed,
    side: input.side,
    amountMicro: input.amountMicro,
    expectedOutMicro: quote.out,
    minOutputMicro: minOut,
    message,
  };
}

// ---- Solana Actions response shapes (spec, no @solana/actions dep) --------

export interface ActionParameter {
  name: string;
  label?: string;
  required?: boolean;
  type?: "text" | "number" | "select";
  min?: number;
  max?: number;
  options?: { label: string; value: string }[];
}

export interface BlinkAction {
  label: string;
  href: string;
  parameters?: ActionParameter[];
}

export interface ActionGetResponse {
  icon: string;
  title: string;
  description: string;
  label: string;
  disabled?: boolean;
  links?: { actions: BlinkAction[] };
}

function tradeHref(baseUrl: string, marketPda: string, side: BlinkSide | "{side}"): string {
  return `${baseUrl}/api/actions/trade?market=${marketPda}&side=${side}&amount={amount}`;
}

function sideParameter(): ActionParameter {
  return {
    name: "side",
    label: "Side",
    required: true,
    type: "select",
    options: [
      { label: "YES", value: "yes" },
      { label: "NO", value: "no" },
    ],
  };
}

function amountParameter(): ActionParameter {
  // Quick-pick presets render as buttons in wallets — far less error-prone
  // than a free-form number in a Blink card. Any 1–1000 mUSDC still works
  // via a direct POST; the presets only shape the card UI.
  return {
    name: "amount",
    label: "Amount (mUSDC)",
    required: true,
    type: "select",
    options: BLINK_AMOUNT_OPTIONS.map((v) => ({
      label: `${v} mUSDC${v === BLINK_DEFAULT_MUSDC ? " (default)" : ""}`,
      value: String(v),
    })),
  };
}

/** Short human time-left for a market label: "23h left", "45m left". */
export function formatTimeLeft(secondsLeft: number): string {
  if (secondsLeft >= 86400) return `${Math.floor(secondsLeft / 86400)}d left`;
  if (secondsLeft >= 3600) return `${Math.floor(secondsLeft / 3600)}h left`;
  return `${Math.max(1, Math.floor(secondsLeft / 60))}m left`;
}

function marketLabel(m: ListedMarket): string {
  return `${m.asset} > ${m.strike} · ${(m.price * 100).toFixed(1)}% YES · ${formatTimeLeft(m.secondsLeft)}`;
}

/** GET response listing the live markets — one action per market. */
export function buildActionsGetResponse(
  markets: ListedMarket[],
  baseUrl: string,
): ActionGetResponse {
  const base = baseUrl.replace(/\/$/, "");
  return {
    icon: `${base}${BLINK_ICON_PATH}`,
    title: "StrikePulse — Buy YES / NO (devnet)",
    description:
      "Trade a live price-strike market on Solana devnet with a real pm-AMM swap — no liquidation, max loss is your stake. " +
      `Up to ${BLINK_MAX_MARKETS} markets, soonest-expiring first; every market listed quotes a real payout at ${BLINK_DEFAULT_MUSDC} mUSDC. ` +
      "Pick a market, a side and an amount; your wallet signs the swap.",
    label: "Trade",
    links: {
      actions: markets.slice(0, BLINK_MAX_MARKETS).map((m) => ({
        label: marketLabel(m),
        href: tradeHref(base, m.marketPda, "{side}"),
        parameters: [sideParameter(), amountParameter()],
      })),
    },
  };
}

/** GET response for one market — separate Buy YES / Buy NO actions. */
export function buildMarketActionsResponse(
  market: ListedMarket,
  baseUrl: string,
  disabled = false,
): ActionGetResponse {
  const base = baseUrl.replace(/\/$/, "");
  const state = market.resolved
    ? `resolved ${market.winner?.toUpperCase()}`
    : market.expired
      ? "expired"
      : `${formatTimeLeft(market.secondsLeft)}`;
  return {
    icon: `${base}${BLINK_ICON_PATH}`,
    title: `StrikePulse — ${market.asset} > ${market.strike} (devnet)`,
    description:
      `Buy YES or NO in ${market.name} — ${(market.price * 100).toFixed(1)}% YES, ${state}. ` +
      "A real pm-AMM swap on Solana devnet; your wallet signs it. Max loss is your stake. " +
      "If a trade is refused with 'no payout', the market is nearly expired or one-sided — try a larger amount, the other side, or another live market.",
    label: "Trade",
    disabled: disabled || market.resolved || market.expired,
    links: {
      actions: (["yes", "no"] as BlinkSide[]).map((side) => ({
        label: `Buy ${side.toUpperCase()} — ${marketLabel(market)}`,
        href: tradeHref(base, market.marketPda, side),
        parameters: [amountParameter()],
      })),
    },
  };
}
