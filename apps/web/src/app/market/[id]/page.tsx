"use client";

/**
 * Market detail — trading panel + payoff visualizer + Pyth audit proof.
 */
import { useEffect, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { useConnection } from "@solana/wallet-adapter-react";
import type { MarketAccount } from "@pm-amm/sdk";
import TradePanel from "@/components/TradePanel";
import PayoffVisualizer from "@/components/PayoffVisualizer";
import { readOnlyClient } from "@/lib/client";
import type { ListedMarket } from "@/lib/markets";

export default function MarketPage({ params }: { params: { id: string } }) {
  const { connection } = useConnection();
  const [market, setMarket] = useState<ListedMarket | null>(null);
  const [account, setAccount] = useState<MarketAccount | null>(null);
  const [proof, setProof] = useState<unknown>(null);
  const [error, setError] = useState<string | null>(null);
  // Trade amount lives here so the payoff visualizer's stake follows the
  // trade input (ronde 11 P0 #3) instead of a hardcoded 5.
  const [tradeAmount, setTradeAmount] = useState("5");
  const id = Number(params.id);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch("/api/markets");
        const body = (await res.json()) as { ok: boolean; markets?: ListedMarket[] };
        const found = body.markets?.find((m) => m.marketId === id) ?? null;
        if (!alive) return;
        if (!found) {
          setError(`Market #${id} not found (it may have been created before this app started tracking).`);
          return;
        }
        setMarket(found);
        const client = readOnlyClient(connection);
        const acc = await client.fetchMarket(new PublicKey(found.marketPda));
        if (alive) setAccount(acc);
        if (found.resolved) {
          const pr = await fetch(`/api/proof/${id}`);
          if (pr.ok && alive) setProof(await pr.json());
        }
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      alive = false;
    };
  }, [id, connection]);

  if (error) return <main className="mx-auto max-w-5xl px-6 py-10 text-rose-400">{error}</main>;
  if (!market) return <main className="mx-auto max-w-5xl px-6 py-10 text-zinc-500">Loading market…</main>;

  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100">
      <div className="mx-auto max-w-5xl px-6 py-10">
        <a href="/" className="text-sm text-zinc-400 underline">← All markets</a>
        <h1 className="mt-4 text-3xl font-bold">
          {market.asset} &gt; {market.strike.toFixed(2)}
        </h1>
        <p className="mt-1 text-zinc-400">
          Market #{market.marketId} · {market.name} ·{" "}
          <a
            className="underline"
            href={`https://solscan.io/account/${market.marketPda}?cluster=devnet`}
            target="_blank"
            rel="noreferrer"
          >
            Solscan
          </a>
        </p>

        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          <TradePanel market={market} amount={tradeAmount} onAmountChange={setTradeAmount} />
          {account && <PayoffVisualizer market={account} stake={Number(tradeAmount) || 0} />}
        </div>

        {market.resolved && (
          <section className="mt-6 rounded-2xl border border-zinc-800 bg-zinc-900 p-6">
            <h2 className="text-lg font-semibold">Pyth audit proof</h2>
            <p className="mt-1 text-sm text-zinc-400">
              Full proof page: <a className="underline" href={`/proof/${market.marketId}`}>/proof/{market.marketId}</a>
            </p>
            {proof ? (
              <pre className="mt-3 overflow-auto rounded-xl bg-zinc-950 p-4 text-xs text-zinc-300">
                {JSON.stringify(proof, null, 2)}
              </pre>
            ) : (
              <p className="mt-2 text-sm text-zinc-500">
                Resolved {market.winner?.toUpperCase()} — the proof file is being committed.{" "}
                <a className="underline" href={`/api/proof/${market.marketId}`} target="_blank" rel="noreferrer">
                  /api/proof/{market.marketId}
                </a>
              </p>
            )}
          </section>
        )}
      </div>
    </main>
  );
}
