# StrikePulse

**Zero-Liquidation Rolling Crypto Price-Strike Markets with Verifiable Pyth Auto-Resolution on PREDICT pm-AMM.**

StrikePulse is a consumer-grade prediction-market product built on Solana for the **Perps and Prediction Markets Hackathon** (https://hackathons.solana.com/hackathons/perps-and-prediction-markets). It bridges perpetuals and prediction markets: trade a price-strike outcome with **max loss = your stake, no liquidation price, no funding rate** — and every market resolves automatically and verifiably against Pyth oracle data.

- **Main Track:** $100,000 pool (1st $50K, 2nd $30K, 3rd $20K USDC, Solana Foundation)
- **Bounty:** PREDICT $1,000 investment + Backable raise support up to $25K
- **Deadline:** submit before **9 Dec 2026 04:00 WIB** (8 Dec 21:00 UTC)
- **Status:** build sprint 6–8 Dec 2026 (after Zyrelyx submit 6 Dec)

## What it does

1. **Rolling binary price markets (15 min / 1 hr / 24 hr)** for SOL, BTC, ETH — e.g. "SOL > $X at HH:MM UTC?" — created and resolved automatically 24/7, no operator. Minimum on-chain duration: 300 seconds.
2. **Verifiable Pyth Hermes Auto-Resolver** — fixes PREDICT's #1 weakness (centralized/manual resolution). The backend fetches the official Pyth price proof + VAA timestamp at `endTs`, publishes a publicly verifiable audit proof in the UI, then the signer worker calls `resolveMarket` on-chain automatically.
3. **Perps-vs-pm-AMM Payoff & Dynamic Liquidity Visualizer** — a trading panel showing "Max loss = stake, no liquidation, no funding" + implied-probability comparison (pm-AMM vs live spot/perp) + live Dynamic Liquidity `L_eff = L_0 * sqrt(T - t)` and pool LVR estimates.
4. **Dual-Mode Onboarding** — (a) Devnet 1-Tap Burner Wallet (PREDICT `burner.ts` + `useBurnerWallet.ts`, auto-funded 1,000 mUSDC + 0.02 SOL; judges trade → wait for auto-resolve → `claimWinnings` without switching Phantom networks); (b) Mainnet Phantom/Solflare (real USDC, same Program ID, for PREDICT Traction metrics).
5. **Crowd-Seeded Custom Strikes (Commitment Vaults)** — PREDICT `createVault` primitive: users propose custom strikes and crowd-fund the initial liquidity.

## Why this wins

- pm-AMM is mathematically optimal for Gaussian random-walk assets like `price minus a strike` (Paradigm paper, predict-pm-amm.dev §2 & §7). We deliberately do NOT build one-off surprise-event markets (elections/disasters).
- It bridges "Perps" + "Prediction Markets" — resonates with Phoenix (Perps) and World (Prediction/Perps) judges, echoing Stocklana winner Roster Finance (leverage without margin-liquidation risk).
- A 5–15 minute demo loop: judges experience create → trade → Pyth auto-resolve → claim in one visit.

## Stack (0 Rust)

| Layer | Tech |
|---|---|
| Frontend | Next.js + React + TypeScript + Tailwind + `@pm-amm/sdk` + `@solana/web3.js` + `@anchor-lang/core` + `@solana/spl-token` + `@solana/wallet-adapter-react` (deploy: Vercel) |
| Backend & Oracle Verifier | Python + FastAPI (rolling-market scheduler, Pyth Hermes price-feed fetcher + resolution audit-proof store, pool/volume/implied-probability vs spot/perp metrics API, SQLite/PostgreSQL) |
| On-Chain Signer Worker | Node.js/TypeScript **CJS** (must be CJS — `@anchor-lang/core` is CJS; Node ESM fails to import `BN`) using `PmAmmClient.fromProvider` for `send.createMarket` & `send.resolveMarket` |
| RPC | OrbitFlare Developer Plan (free 7 days) — never public devnet RPC (frequent 429 during judge demos); batched reads (`fetchMarkets`) |

## Key on-chain constants

- **Program ID:** `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` (IDENTICAL on devnet & mainnet — a wrong mint/RPC can burn mainnet funds; config is split strictly, default is DEVNET)
- **Devnet mock USDC:** `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`
- **Mainnet real USDC:** `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`

## Repository layout

```
strikepulse/
├── apps/
│   ├── web/        # Next.js frontend (Vercel)
│   ├── api/        # Python FastAPI backend + Pyth Hermes verifier
│   └── signer/     # Node.js CJS signer worker (createMarket / resolveMarket)
├── docs/
│   └── BUILD-SPEC.md   # Full build spec, pitfalls, judging criteria, schedule
├── package.json    # Workspace scripts
└── README.md
```

## Quickstart (devnet)

```bash
# Frontend
cd apps/web && npm install && npm run dev

# Backend
cd apps/api && python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt && uvicorn main:app --reload

# Signer worker (CJS)
cd apps/signer && npm install && npm run dev
```

Copy `.env.example` to `.env` and fill in your RPC URL. **Default cluster is DEVNET.** Mainnet only when explicitly enabled.

## Technical pitfalls (must avoid)

1. **USDC unit mismatch:** `send.createMarket` / `depositLiquidity` use human units (50 = 50 USDC); `send.swap` & `send.redeemPair` use raw 6-decimal units (5_000_000 = 5 USDC).
2. **SlippageExceeded (6007):** do NOT use `estimateSwapOutput` (ignores the 2% fee and does not update `L_eff` accrual from `lastAccrualTs` to `now` — off by +15–80% on idle markets). **Always use `quoteSwap()` from `pm-amm-helpers.ts`.**
3. **Two copies of `@solana/web3.js`** break `PublicKey instanceof` — ensure a single copy. Next.js is safe (Vite needs a Buffer polyfill).
4. **Mainnet/Devnet:** identical Program ID on both clusters — split mint/RPC config strictly; default DEVNET.
5. **RPC 429:** use OrbitFlare + batched reads; never rely on public RPC.

## Rules (disqualification / zero score if violated)

- **Real transactions to the Program ID above** — no off-chain mock/simulation. Judges audit the repo via MCP.
- **No wash trading** (cycling transactions between your own wallets to inflate traction) — easily traced on Solscan, instant disqualification.
- **Public repo** (required for PREDICT; also eases Main Track judge audit).
- **Original work** — core code original for this hackathon; open-source libraries/components allowed if clearly disclosed.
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
