# StrikePulse

**Zero-Liquidation Rolling Crypto Price-Strike Markets with Verifiable Pyth Auto-Resolution on PREDICT pm-AMM.**

StrikePulse is a consumer-grade prediction-market product built on Solana for the **Perps and Prediction Markets Hackathon** (https://hackathons.solana.com/hackathons/perps-and-prediction-markets). It bridges perpetuals and prediction markets: trade a price-strike outcome with **max loss = your stake, no liquidation price, no funding rate** — and every market resolves automatically and verifiably against Pyth oracle data.

- **Main Track:** $50,000 total, 6 paid places — 1st $9,900, 2nd $9,000, 3rd $8,500, 4th $8,000, 5th $7,500, 6th $7,100 (verified live 3 Dec 2026; the $100K/3-place figure from early research is outdated)
- **Judges:** Solana Foundation + World + Phoenix + Solflare
- **Bounty:** PREDICT $1,000 investment + Backable raise support up to $25K
- **Deadline:** submit before **9 Dec 2026 04:00 WIB** (8 Dec 21:00 UTC)
- **Status:** build sprint 3–8 Dec 2026 — live demo: (Vercel URL added on deploy)

## What it does

1. **Rolling binary price markets (15 min / 1 hr / 24 hr)** for SOL, BTC, ETH — e.g. "SOL > $X at HH:MM UTC?" — created and resolved automatically 24/7, no operator. Minimum on-chain duration: 300 seconds.
2. **Verifiable Pyth Hermes Auto-Resolver** — fixes PREDICT's #1 weakness (centralized/manual resolution). At a market's `endTs` the resolver fetches the official Pyth price update (price + VAA), publishes it as a public audit proof (`proofs/<marketId>.json`, re-verifiable at hermes.pyth.network), then calls `resolveMarket` on-chain automatically.
3. **Perps-vs-pm-AMM Payoff & Dynamic Liquidity Visualizer** — a trading panel showing "Max loss = stake, no liquidation, no funding" + implied-probability comparison + live Dynamic Liquidity `L_eff = L_0 * sqrt(T - t)` and pool LVR estimates.
4. **Dual-Mode Onboarding** — (a) Devnet 1-Tap Burner Wallet (PREDICT `burner.ts`, auto-funded 1,000 mUSDC + 0.02 SOL; judges trade → wait for auto-resolve → `claimWinnings` without switching Phantom networks); (b) Mainnet Phantom/Solflare (real USDC, same Program ID, for PREDICT Traction metrics).
5. **Crowd-Seeded Custom Strikes (Commitment Vaults)** — PREDICT `createVault` primitive: users propose custom strikes and crowd-fund the initial liquidity.

## Why this wins

- pm-AMM is mathematically optimal for Gaussian random-walk assets like `price minus a strike` (Paradigm paper, predict-pm-amm.dev §2 & §7). We deliberately do NOT build one-off surprise-event markets (elections/disasters).
- It bridges "Perps" + "Prediction Markets" — resonates with Phoenix (Perps) and World (Prediction/Perps) judges, echoing Stocklana winner Roster Finance (leverage without margin-liquidation risk).
- A 5–15 minute demo loop: judges experience create → trade → Pyth auto-resolve → claim in one visit.

## Stack (0 Rust)

| Layer | Tech |
|---|---|
| Frontend | Next.js 14 + React 18 + TypeScript + Tailwind + `@pm-amm/sdk` 0.2.0 + `@solana/web3.js` + `@anchor-lang/core` + `@solana/spl-token` + `@solana/wallet-adapter-react` (deploy: Vercel) |
| Backend & Oracle Verifier | **TypeScript** — Vercel API routes (`/api/roll`, `/api/resolve`, `/api/markets`, `/api/proof/[id]`) + Node CJS worker (`worker/resolver.cjs`). See "Deviation from the original spec" below. |
| Scheduler | GitHub Actions every 5 min (`.github/workflows/resolver.yml`) — the VM is ephemeral and Vercel Hobby crons only run daily |
| On-Chain Signer Worker | Node.js **CJS** (must be CJS — `@anchor-lang/core` is CJS; Node ESM fails to import `BN`) using `PmAmmClient.fromProvider` for `send.createMarket` & `send.resolveMarket` |
| RPC | Helius Developer plan (free month) or OrbitFlare Developer Plan (free 7 days) — never public devnet RPC alone (frequent 429 during judge demos); batched reads (`fetchMarkets`), poll ≥ 15 s |

### Deviation from the original spec (documented, not hidden)

The original BUILD-SPEC planned a Python + FastAPI backend. That was replaced with TypeScript (Vercel API routes + the Node CJS worker) because there is **no persistent Python host available** in this environment (the build VM is replaced about hourly; Vercel Hobby cron only runs daily, which cannot drive a 15-minute rolling market). The Pyth verifier + audit-proof function is fully preserved — only the language changed. The Python scaffold in `apps/api/` remains in the repo as a local-only reference implementation and is **not used in deployment**; the live backend is TypeScript.

## Key on-chain constants

- **Program ID:** `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` (IDENTICAL on devnet & mainnet — a wrong mint/RPC can burn mainnet funds; config is split strictly, default is DEVNET)
- **Devnet mock USDC:** `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`
- **Mainnet real USDC:** `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`
- **Pyth feeds:** SOL `ef0d8b6f…`, BTC `e62df6c8…`, ETH `ff61491a…` (full IDs in `apps/web/src/lib/pyth.ts`)

## Repository layout

```
strikepulse/
├── apps/
│   ├── web/        # Next.js frontend + Vercel API routes (deploy: Vercel)
│   ├── api/        # Python FastAPI reference implementation (NOT used in deployment)
│   └── signer/     # Node.js CJS signer worker scaffold (createMarket / resolveMarket)
├── worker/
│   └── resolver.cjs  # Rolling markets + Pyth auto-resolver (GitHub Actions)
├── proofs/           # Public Pyth audit proofs, proofs/<marketId>.json + registry.json
├── .github/workflows/resolver.yml  # Every 5 min: roll + resolve + commit proofs
├── docs/
│   └── BUILD-SPEC.md   # Full build spec, pitfalls, judging criteria, schedule
├── package.json    # Workspace scripts
└── README.md
```

## Quickstart (devnet)

```bash
# Install (workspace root)
npm install

# Frontend (Next.js)
npm run web:dev        # http://localhost:3000

# Resolver worker (dry run first)
STRIKEPULSE_DRY_RUN=1 SIGNER_KEYPAIR_PATH=./builder-keypair.json node worker/resolver.cjs
# Live (devnet, creates + resolves real markets)
SIGNER_KEYPAIR_PATH=./builder-keypair.json node worker/resolver.cjs
```

Copy `.env.example` to `.env` and fill in your RPC URL. **Default cluster is DEVNET.** Mainnet only when explicitly enabled. The builder keypair is devnet-only and must never be committed (see `.gitignore`).

## How resolution is verified (the core claim)

1. A market expires at `endTs`.
2. The resolver fetches `GET https://hermes.pyth.network/v2/updates/price/<endTs>?ids[]=<feed>` — the official Pyth price update for that exact second, with its VAA.
3. The price decides the side (`price > strike` → YES, else NO). The full proof (price, VAA, Hermes URL, resolve signature) is written to `proofs/<marketId>.json` and committed.
4. `resolveMarket` is called on-chain with that side.
5. Anyone can re-verify: open the Hermes URL in the proof — the returned price at `publish_time` must match `pyth.price`, and the VAA must match `pyth.vaa`. The proof is also served at `/api/proof/<marketId>`.

## Technical pitfalls (must avoid)

1. **USDC unit mismatch:** `send.createMarket` / `depositLiquidity` use human units (50 = 50 USDC); `send.swap` & `send.redeemPair` use raw 6-decimal units (5_000_000 = 5 USDC).
2. **SlippageExceeded (6007):** do NOT use `estimateSwapOutput` (ignores the 2% fee and does not update `L_eff` accrual from `lastAccrualTs` to `now` — off by +15–80% on idle markets). **Always use `quoteSwap()` from `pm-amm-helpers.ts`.**
3. **Two copies of `@solana/web3.js`** break `PublicKey instanceof` — ensure a single copy (enforced by the workspace lockfile; React is pinned to 18.3.1 via `overrides` for Next 14).
4. **Mainnet/Devnet:** identical Program ID on both clusters — split mint/RPC config strictly; default DEVNET.
5. **RPC 429:** use Helius/OrbitFlare + batched reads; never rely on public RPC.

## Rules (disqualification / zero score if violated)

- **Real transactions to the Program ID above** — no off-chain mock/simulation. Judges audit the repo via MCP.
- **No wash trading** (cycling transactions between your own wallets to inflate traction) — easily traced on Solscan, instant disqualification.
- **Public repo** (required for PREDICT; also eases Main Track judge audit).
- **Original work** — core code original for this hackathon; open-source libraries/components allowed if clearly disclosed. The PREDICT reference files (`pm-amm-helpers.ts`, `burner.ts`) are copied verbatim from predict-pm-amm.dev with attribution headers, as their docs instruct.
- **Submit:** press **Submit Project** (not just Save Draft) before 8 Dec 21:00 UTC. 1 submission per account/team.
- **A Solana wallet must be linked** (Phantom/Solflare/Backpack, supports `solana:signMessage`) — the submit form blocks without one.
- **PREDICT $1,000 is an INVESTMENT, not a grant** (+ Backable raise support up to $25,000; organizers may choose no winner at all). Do not claim it as cash prize.

## References

- https://predict-pm-amm.dev/hackathon.md (official PREDICT hackathon guide)
- https://predict-pm-amm.dev/llms.txt (SDK spec, program ID, mint)
- https://www.paradigm.xyz/writing/pm-amm (pm-AMM paper)
- https://hackathons.solana.com/hackathons/perps-and-prediction-markets (competition page)

## Team

- **HASAN ASGAP** — aldyfitry67@gmail.com (solo)
- Built for the Solana "Perps and Prediction Markets" Hackathon, Dec 2026.

## License

MIT — see [LICENSE](LICENSE).
