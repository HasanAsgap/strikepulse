"use client";

/**
 * Create a custom price-strike market.
 *
 * The creator's wallet becomes the market authority (it can resolve the
 * market after expiry — the same responsibility the StrikePulse builder has
 * for rolling markets, but here it is explicit and visible). Strike defaults
 * to the live Pyth spot price, rounded clean.
 */
import { useEffect, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { fetchSpotPrice } from "@/lib/pyth";
import { marketName, roundStrike, ROLLING_ASSETS, type RollingAsset } from "@/lib/markets";
import { useBurner } from "@/components/providers";
import { walletClient } from "@/lib/client";

export default function CreatePage() {
  const { connection } = useConnection();
  const { publicKey: walletPk, signTransaction, signAllTransactions } = useWallet();
  const burner = useBurner();
  const [asset, setAsset] = useState<RollingAsset>("SOL");
  const [spot, setSpot] = useState<number | null>(null);
  const [strike, setStrike] = useState("");
  const [duration, setDuration] = useState(3600);
  const [seed, setSeed] = useState("20");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetchSpotPrice(asset)
      .then((p) => {
        if (!alive) return;
        setSpot(p);
        setStrike(String(roundStrike(asset, p)));
      })
      .catch(() => {
        if (alive) setSpot(null);
      });
    return () => {
      alive = false;
    };
  }, [asset]);

  const signer = walletPk ? "wallet" : burner.keypair ? "burner" : null;

  async function create() {
    const strikeNum = Number(strike);
    const seedNum = Number(seed);
    if (!strikeNum || !seedNum || duration < 300) {
      setMsg("Check strike, seed and duration (minimum 300 s).");
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const end = Math.floor(Date.now() / 1000) + duration;
      const name = marketName(asset, strikeNum, end);
      let result: { marketId: number; marketPda: string; signature: string };
      if (signer === "wallet" && walletPk) {
        const client = walletClient(connection, {
          publicKey: walletPk,
          signTransaction,
          signAllTransactions,
        } as never);
        result = await client.send.createMarket({
          name,
          durationSecs: duration,
          initialPriceBps: 5000,
          depositUsdc: seedNum,
        });
      } else if (burner.client) {
        result = await burner.client.send.createMarket({
          name,
          durationSecs: duration,
          initialPriceBps: 5000,
          depositUsdc: seedNum,
        });
      } else {
        throw new Error("no signer");
      }
      setMsg(
        `Market #${result.marketId} created — ${name}. You are the authority: resolve it after expiry with the Pyth price at endTs. Open it: /market/${result.marketId}`,
      );
      await burner.refresh();
    } catch (e) {
      setMsg(`Create failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100">
      <div className="mx-auto max-w-2xl px-6 py-10">
        <a href="/" className="text-sm text-zinc-400 underline">← All markets</a>
        <h1 className="mt-4 text-3xl font-bold">Create a price-strike market</h1>
        <p className="mt-2 text-zinc-400">
          Binary market: “{asset} price above the strike at expiry?” You seed the liquidity
          (human mUSDC) and become the market authority — you resolve it after expiry.
        </p>

        <div className="mt-6 space-y-4 rounded-2xl border border-zinc-800 bg-zinc-900 p-6">
          <label className="block text-sm text-zinc-400">
            Asset
            <select
              value={asset}
              onChange={(e) => setAsset(e.target.value as RollingAsset)}
              className="mt-1 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-white"
            >
              {ROLLING_ASSETS.map((a) => (
                <option key={a} value={a}>{a}</option>
              ))}
            </select>
          </label>
          <p className="text-sm text-zinc-400">
            Live Pyth spot: {spot !== null ? `$${spot.toLocaleString()}` : "loading…"}
          </p>
          <label className="block text-sm text-zinc-400">
            Strike price (USD)
            <input
              value={strike}
              onChange={(e) => setStrike(e.target.value.replace(/[^0-9.]/g, ""))}
              inputMode="decimal"
              className="mt-1 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-lg text-white"
            />
          </label>
          <label className="block text-sm text-zinc-400">
            Duration
            <select
              value={duration}
              onChange={(e) => setDuration(Number(e.target.value))}
              className="mt-1 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-white"
            >
              <option value={900}>15 minutes</option>
              <option value={3600}>1 hour</option>
              <option value={86400}>24 hours</option>
              <option value={604800}>7 days</option>
            </select>
          </label>
          <label className="block text-sm text-zinc-400">
            Seed liquidity (mUSDC, human units)
            <input
              value={seed}
              onChange={(e) => setSeed(e.target.value.replace(/[^0-9.]/g, ""))}
              inputMode="decimal"
              className="mt-1 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-lg text-white"
            />
          </label>
          <p className="text-xs text-zinc-500">
            Creating a market costs ~0.04 SOL in fees (builder wallet) plus the seed. Signer:{" "}
            {signer ?? "none — use the burner (auto-created) or connect Phantom/Solflare"}.
          </p>
          <button
            onClick={create}
            disabled={busy || !signer}
            className="w-full rounded-xl bg-emerald-600 px-4 py-3 font-semibold text-white disabled:opacity-40"
          >
            {busy ? "Creating…" : "Create market"}
          </button>
          {msg && <p className="break-all text-sm text-zinc-300">{msg}</p>}
        </div>
      </div>
    </main>
  );
}
