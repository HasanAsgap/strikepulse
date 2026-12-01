import { CLUSTER, MARKET_ASSETS, MARKET_DURATIONS } from "@/lib/config";

export default function Home() {
  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100">
      <div className="mx-auto max-w-5xl px-6 py-16">
        <p className="text-sm font-semibold uppercase tracking-widest text-emerald-400">
          StrikePulse — Solana Perps &amp; Prediction Markets
        </p>
        <h1 className="mt-4 text-4xl font-bold leading-tight sm:text-5xl">
          Price-strike markets with zero liquidation.
        </h1>
        <p className="mt-4 max-w-2xl text-lg text-zinc-400">
          Trade a crypto price-strike outcome. Max loss is your stake — no
          liquidation price, no funding rate. Every market resolves
          automatically and verifiably against Pyth oracle data.
        </p>

        <div className="mt-8 flex flex-wrap gap-3">
          <span className="rounded-full border border-zinc-700 px-4 py-2 text-sm">
            Cluster: {CLUSTER}
          </span>
          <span className="rounded-full border border-zinc-700 px-4 py-2 text-sm">
            Assets: {MARKET_ASSETS.join(" · ")}
          </span>
          <span className="rounded-full border border-zinc-700 px-4 py-2 text-sm">
            Durations: {MARKET_DURATIONS.map((d) => `${d / 60}m`).join(" · ")}
          </span>
        </div>

        <section className="mt-12 rounded-2xl border border-zinc-800 bg-zinc-900 p-6">
          <h2 className="text-xl font-semibold">How it works</h2>
          <ol className="mt-4 list-decimal space-y-2 pl-5 text-zinc-300">
            <li>Pick an asset and a strike — a rolling market is created on-chain via the PREDICT pm-AMM program.</li>
            <li>Trade YES/NO with USDC. Your worst case is the stake you put in.</li>
            <li>At expiry, the Pyth Hermes auto-resolver fetches the official price proof and resolves the market on-chain.</li>
            <li>Winners claim with one click. The audit proof is public in the UI.</li>
          </ol>
          <p className="mt-6 text-sm text-zinc-500">
            Build sprint: 6–8 Dec 2026. Live demo and full trading UI land during the sprint — see docs/BUILD-SPEC.md.
          </p>
        </section>
      </div>
    </main>
  );
}
