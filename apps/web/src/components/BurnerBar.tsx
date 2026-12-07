"use client";

/**
 * 1-tap burner wallet bar: address, balances, fund button, export/reset.
 * Devnet only — the key lives in localStorage.
 */
import { useState } from "react";
import { useBurner } from "@/components/providers";

export default function BurnerBar() {
  const burner = useBurner();
  const [showKey, setShowKey] = useState(false);
  const [copied, setCopied] = useState(false);

  if (!burner.keypair) return null;
  const addr = burner.keypair.publicKey.toBase58();

  return (
    <div className="mt-8 rounded-2xl border border-zinc-800 bg-zinc-900 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm font-semibold">1-tap burner wallet</span>
        <code className="rounded bg-zinc-950 px-2 py-1 text-xs text-zinc-300">
          {addr.slice(0, 6)}…{addr.slice(-4)}
        </code>
        <span className="text-sm text-zinc-400">
          {burner.balances
            ? `${burner.balances.sol.toFixed(3)} SOL · ${burner.balances.usdc.toFixed(0)} mUSDC`
            : "loading balances…"}
        </span>
        <button
          onClick={() => void burner.refresh()}
          className="rounded-lg border border-zinc-700 px-3 py-1 text-xs"
        >
          Refresh
        </button>
        <button
          onClick={async () => {
            setCopied(false);
            const { exportBurner } = await import("@/lib/burner");
            const k = exportBurner();
            if (k) {
              await navigator.clipboard.writeText(k);
              setCopied(true);
            }
          }}
          className="rounded-lg border border-zinc-700 px-3 py-1 text-xs"
        >
          {copied ? "Copied!" : "Export key"}
        </button>
        <button
          onClick={() => setShowKey((v) => !v)}
          className="rounded-lg border border-zinc-700 px-3 py-1 text-xs"
        >
          {showKey ? "Hide" : "New wallet"}
        </button>
      </div>
      {burner.fundMessage && <p className="mt-2 text-xs text-zinc-400">{burner.fundMessage}</p>}
      {showKey && (
        <p className="mt-2 text-xs text-zinc-500">
          A new burner starts empty — fund it from the faucet (1,000 mUSDC + devnet SOL, 1 claim
          per wallet per hour).{" "}
          <button onClick={() => burner.reset()} className="underline">
            Create a fresh burner now
          </button>
        </p>
      )}
      <p className="mt-2 text-xs text-zinc-500">
        Devnet only. The burner key is stored in this browser — never use it with real funds.
        Prefer Phantom / Solflare (top right) for a real wallet.
      </p>
    </div>
  );
}
