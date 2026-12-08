"use client";

/**
 * Trade panel for one StrikePulse market.
 *
 * Buy YES/NO with mUSDC (quoteSwap() — NEVER estimateSwapOutput), sell back
 * to USDC, and claim winnings once resolved. Works with the 1-tap burner
 * wallet (default) or a connected Phantom/Solflare wallet.
 *
 * Units: amounts the user types are HUMAN mUSDC (5 = 5 mUSDC); send.swap
 * takes RAW 6-dp micro-units — the conversion happens here, in one place.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import type { MarketAccount, SwapDirection } from "@pm-amm/sdk";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { marketState, minOutput, quoteSwap, type SwapQuote } from "@/lib/pm-amm-helpers";
import { readOnlyClient, walletClient } from "@/lib/client";
import { useBurner } from "@/components/providers";
import type { ListedMarket } from "@/lib/markets";

const MICRO = 1_000_000;

function fmt(n: number, d = 2): string {
  return n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
}

export default function TradePanel({
  market,
  amount: amountProp,
  onAmountChange,
}: {
  market: ListedMarket;
  /** Controlled trade amount (mUSDC in buy mode, tokens in sell mode). When
   * the market page passes it, the payoff visualizer's stake follows the
   * same input (ronde 11 P0 #3). Falls back to local state when omitted. */
  amount?: string;
  onAmountChange?: (v: string) => void;
}) {
  const { connection } = useConnection();
  const { publicKey: walletPk, signTransaction, signAllTransactions } = useWallet();
  const burner = useBurner();
  const [account, setAccount] = useState<MarketAccount | null>(null);
  const [internalAmount, setInternalAmount] = useState("5");
  const amount = amountProp ?? internalAmount;
  const setAmount = onAmountChange ?? setInternalAmount;
  const [mode, setMode] = useState<"buy" | "sell">("buy");
  const [side, setSide] = useState<"yes" | "no">("yes");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [yesBal, setYesBal] = useState(0);
  const [noBal, setNoBal] = useState(0);

  const pda = useMemo(() => new PublicKey(market.marketPda), [market.marketPda]);

  const load = useCallback(async () => {
    const client = readOnlyClient(connection);
    const m = await client.fetchMarket(pda);
    setAccount(m);
    const owner = walletPk ?? burner.keypair?.publicKey ?? null;
    if (m && owner) {
      const yesMint = client.yesMint(pda);
      const noMint = client.noMint(pda);
      const [y, n] = await Promise.all([
        connection.getTokenAccountBalance(getAssociatedTokenAddressSync(yesMint, owner)).catch(() => null),
        connection.getTokenAccountBalance(getAssociatedTokenAddressSync(noMint, owner)).catch(() => null),
      ]);
      setYesBal(Number(y?.value.uiAmount ?? 0));
      setNoBal(Number(n?.value.uiAmount ?? 0));
    }
  }, [connection, pda, walletPk, burner.keypair]);

  useEffect(() => {
    void load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, [load]);

  const st = account ? marketState(account) : null;
  const amountMicro = Math.round((Number(amount) || 0) * MICRO);
  const sideBal = side === "yes" ? yesBal : noBal;
  const direction: SwapDirection =
    mode === "buy"
      ? side === "yes"
        ? "usdcToYes"
        : "usdcToNo"
      : side === "yes"
        ? "yesToUsdc"
        : "noToUsdc";
  let quote: SwapQuote | null = null;
  try {
    quote = account && amountMicro > 0 && st && !st.expired && !st.resolved
      ? quoteSwap(account, direction, amountMicro)
      : null;
  } catch {
    quote = null;
  }

  const signer = walletPk ? "wallet" : burner.keypair ? "burner" : null;

  async function trade() {
    if (!account || !quote || !signer) return;
    setBusy(true);
    setMsg(null);
    try {
      let sig: string;
      if (signer === "wallet" && walletPk) {
        const client = walletClient(connection, {
          publicKey: walletPk,
          signTransaction,
          signAllTransactions,
        } as never);
        sig = await client.send.swap(pda, direction, amountMicro, minOutput(quote));
      } else if (burner.client) {
        sig = await burner.client.send.swap(pda, direction, amountMicro, minOutput(quote));
      } else {
        throw new Error("no signer");
      }
      setMsg(
        mode === "buy"
          ? `Bought ${fmt(quote.out / MICRO)} ${side.toUpperCase()} for ${amount} mUSDC — ${sig.slice(0, 12)}…`
          : `Sold ${amount} ${side.toUpperCase()} for ≈ ${fmt(quote.out / MICRO)} mUSDC — ${sig.slice(0, 12)}…`,
      );
      await load();
      await burner.refresh();
    } catch (e) {
      setMsg(`Trade failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  async function claim() {
    if (!signer) return;
    setBusy(true);
    setMsg(null);
    try {
      let sig: string;
      if (signer === "wallet" && walletPk) {
        const client = walletClient(connection, {
          publicKey: walletPk,
          signTransaction,
          signAllTransactions,
        } as never);
        sig = await client.send.claimWinnings(pda);
      } else if (burner.client) {
        sig = await burner.client.send.claimWinnings(pda);
      } else {
        throw new Error("no signer");
      }
      setMsg(`Claimed winnings — ${sig.slice(0, 12)}… (1 mUSDC per winning token)`);
      await load();
      await burner.refresh();
    } catch (e) {
      setMsg(`Claim failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  if (!st) return <div className="text-sm text-zinc-500">Loading market…</div>;

  return (
    <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-6">
      <div className="flex items-baseline justify-between">
        <h2 className="text-lg font-semibold">Trade — {market.asset} &gt; {market.strike}</h2>
        <span className="text-2xl font-bold text-emerald-400">{fmt(st.price * 100, 1)}% YES</span>
      </div>
      <p className="mt-1 text-sm text-zinc-400">
        Expires {new Date(market.endTs * 1000).toLocaleString()} ·{" "}
        {st.expired ? "expired" : `${Math.floor(st.secondsLeft / 60)}m left`} ·{" "}
        {st.resolved
          ? `resolved ${st.winner?.toUpperCase()}`
          : st.expired
            ? "expired — awaiting resolution"
            : "live"}
      </p>

      <div className="mt-4 grid grid-cols-2 gap-2">
        <button
          onClick={() => setMode("buy")}
          className={`rounded-xl px-4 py-2 text-sm font-semibold ${mode === "buy" ? "bg-zinc-100 text-zinc-900" : "bg-zinc-800 text-zinc-300"}`}
        >
          Buy
        </button>
        <button
          onClick={() => setMode("sell")}
          className={`rounded-xl px-4 py-2 text-sm font-semibold ${mode === "sell" ? "bg-zinc-100 text-zinc-900" : "bg-zinc-800 text-zinc-300"}`}
        >
          Sell
        </button>
      </div>

      <div className="mt-2 grid grid-cols-2 gap-2">
        <button
          onClick={() => setSide("yes")}
          className={`rounded-xl px-4 py-3 font-semibold ${side === "yes" ? "bg-emerald-600 text-white" : "bg-zinc-800 text-zinc-300"}`}
        >
          YES {fmt(st.price * 100, 1)}%
        </button>
        <button
          onClick={() => setSide("no")}
          className={`rounded-xl px-4 py-3 font-semibold ${side === "no" ? "bg-rose-600 text-white" : "bg-zinc-800 text-zinc-300"}`}
        >
          NO {fmt((1 - st.price) * 100, 1)}%
        </button>
      </div>

      <label className="mt-4 block text-sm text-zinc-400">
        {mode === "buy" ? "Amount (mUSDC)" : `Amount (${side.toUpperCase()} tokens)`}
        <input
          value={amount}
          onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
          inputMode="decimal"
          className="mt-1 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-lg text-white"
        />
      </label>
      {mode === "sell" && (
        <button
          onClick={() => setAmount(String(sideBal))}
          disabled={sideBal <= 0}
          className="mt-1 text-xs text-emerald-400 underline disabled:opacity-40"
        >
          Max: {fmt(sideBal)} {side.toUpperCase()}
        </button>
      )}
      <p className="mt-2 text-sm text-zinc-400">
        {quote
          ? mode === "buy"
            ? `You receive ≈ ${fmt(quote.out / MICRO)} ${side.toUpperCase()} tokens (fee ${fmt(quote.fee / MICRO)} mUSDC). Max loss = your stake — no liquidation, no funding rate.`
            : `You receive ≈ ${fmt(quote.out / MICRO)} mUSDC for ${amount} ${side.toUpperCase()} tokens (fee ${fmt(quote.fee / MICRO)} mUSDC).`
          : "Enter an amount to see the exact quote."}
      </p>
      <p className="mt-1 text-xs text-zinc-500">
        Your position: {fmt(yesBal)} YES · {fmt(noBal)} NO · signer: {signer ?? "none — connect a wallet or use the burner"}
      </p>

      <div className="mt-4 flex gap-2">
        <button
          onClick={trade}
          disabled={busy || !quote || st.expired || st.resolved || (mode === "sell" && (Number(amount) || 0) > sideBal)}
          className="flex-1 rounded-xl bg-emerald-600 px-4 py-3 font-semibold text-white disabled:opacity-40"
        >
          {busy ? "Working…" : mode === "buy" ? `Buy ${side.toUpperCase()}` : `Sell ${side.toUpperCase()}`}
        </button>
        {st.resolved && (
          <button
            onClick={claim}
            disabled={busy || (st.winner === "yes" ? yesBal : noBal) <= 0}
            className="flex-1 rounded-xl bg-amber-600 px-4 py-3 font-semibold text-white disabled:opacity-40"
          >
            Claim winnings
          </button>
        )}
      </div>
      {msg && <p className="mt-3 break-all text-sm text-zinc-300">{msg}</p>}
      <p className="mt-3 text-xs text-zinc-500">
        Quote via quoteSwap() (fee-aware, accrual-corrected) — never estimateSwapOutput. Audit proof:{" "}
        <a className="underline" href={`/api/proof/${market.marketId}`} target="_blank" rel="noreferrer">
          /api/proof/{market.marketId}
        </a>
      </p>
    </div>
  );
}
