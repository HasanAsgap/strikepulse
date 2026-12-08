# StrikePulse

**Zero-Liquidation Rolling Crypto Price-Strike Markets with Verifiable Pyth Auto-Resolution on PREDICT pm-AMM.**

StrikePulse is a consumer-grade prediction-market product built on Solana for the **Perps and Prediction Markets Hackathon** (https://hackathons.solana.com/hackathons/perps-and-prediction-markets). It bridges perpetuals and prediction markets: trade a price-strike outcome with **max loss = your stake, no liquidation price, no funding rate** — and every market resolves automatically and verifiably against Pyth oracle data.

- **Main Track:** $50,000 total, 6 paid places — 1st $9,900, 2nd $9,000, 3rd $8,500, 4th $8,000, 5th $7,500, 6th $7,100 (verified live 3 Dec 2026; the $100K/3-place figure from early research is outdated)
- **Judges:** Solana Foundation + World + Phoenix + Solflare
- **Bounty:** PREDICT $1,000 investment + Backable raise support up to $25K
- **Deadline:** submit before **9 Dec 2026 04:00 WIB** (8 Dec 21:00 UTC)
- **Status:** build sprint 3–8 Dec 2026 — live demo: https://strikepulse.vercel.app
  (production domain, public — verified 200 + renders 4 Dec 2026; the
  deployment-specific URL `strikepulse-3fxm8k59n-hasan-asgap.vercel.app`
  serves the same build but sits behind Vercel Authentication for anonymous
  visitors, so always link the production domain)

## Live status (honest, verified live 8 Dec 2026 ~08:13 WIB)

- **Ronde 11 (8 Dec ~08:13 WIB, P0 Neon):** vaults crash fixed (vaultId > 2^53 renders via BigInt/toString, commit UI wired); Blink CORS live (OPTIONS 204, Allow-Origin *, dial.to preflight passes); LVR bug fixed (raw micro-units / 1e6 — market 133632560351289 now shows ~10.20 mUSDC/day on a 19.62 mUSDC pool, not 10.104.474 mUSDC); liquidations notional corrected (OKX ctVal BTC 0.01 / ETH 0.1 / SOL 1 — max BTC now ~$7.011, not $5.546.464) + cache no-store (feed no longer frozen); perps + venues/oracle now visible in UI (live widget + interactive hedge simulator, labelled SIMULATION); Sell tab (yesToUsdc/noToUsdc); site links (GitHub/video/Blink) in header/footer; video v4 mirror public at https://github.com/HasanAsgap/strikepulse/releases/download/demo-v4-20261208/strikepulse-demo-v4.mp4 (YouTube verification still under review); resolver workflow_dispatch verified + rebase race fix (external 5-min pinger needs a GitHub PAT + cron-job.org setup — documented in docs/RESOLVER-EXTERNAL-TRIGGER.md); Vercel KV still not provisioned (cache memory — needs dashboard step, documented).

- **Demo:** live on Vercel (https://strikepulse.vercel.app — production domain, public), re-verified 8 Dec 08:13 WIB: HTTP 200, `/api/markets` returns **292 markets**. Devnet, SOL/BTC/ETH, durations 15m/1h/24h, burner funded 1,000 mUSDC. No wallet needed to explore: a burner wallet is built in, and every market carries a public proof link.
- **On-chain resolution (verified 8 Dec 08:13 WIB): 234 of 292 markets resolved on-chain** in `/api/markets` — **100 YES / 134 NO**. **55 markets live** (rolling). **3 expired-unresolved — the 3 permanently unresolved legacy markets** (see below). The 6 batch-7-Dec-21:36/21:40Z markets (15m/1h, builder-authority) were resolved by manual resolver run 47934195406, 8 Dec 05:35 WIB (3 YES, 3 NO); the roll created 9 new markets (total 255 → 264); the count has since grown to 292 as the roll continues (manual resolver run 47944192079, 8 Dec 06:25 WIB). Earlier: the 3 batch-7-Dec-20:51Z markets were resolved by manual resolver run 47919300845, 8 Dec 04:09 WIB (SOL YES, BTC NO, ETH YES); the 3 batch-7-Dec-21:23Z markets by manual resolver run 47922581399, 8 Dec 04:26 WIB (all NO). **0 organic users / 0 organic trades** — the only trades are the E2E run, the builder, and 4 disclosed demo trades from 4 burner wallets (devnet demo, not organic users; 5 mUSDC each: v3 burners YES 9.10 + NO 10.48 on SOL > 61.00, 6 Dec 22:28 WIB; v4 filming burners YES 9.19 slot 530228242 + YES 7.97 slot 530229027 on the same market, 7 Dec ~03:50–04:05 WIB — all finalized on-chain). **No wash trading, ever.**
- **On-chain PDA resolution authority — LIVE since 7 Dec 2026 (fix ronde 4).** The `strikepulse_pda` program (`AnZbjPsfLPwvpecNyPq38PanDQ2VUBxpdxA4XPMZG4Wh`, devnet) owns authority PDA `Dra4HNucn8ZzpTWM3M4Exanrqd9m5kVayjUkFJLEh8Hm`. **3 PDA markets created and resolved via the program** (`resolve_via_pda`, permissionless, from a Wormhole-verified Pyth `PriceUpdateV2` inside `[endTs, endTs+120s]`): #25338555363925 (push fallback, proof PARTIAL), #133979170113749 and #61008603765455 (**VAA-posted, proofs FULL MATCH** — price + publish time + VAA all verified three ways: decoded VAA payload, on-chain `PriceUpdateV2` account, resolve tx log `market … resolved via PDA`). New 24h markets are created under the PDA authority by the keeper; 15m/1h markets stay on the legacy builder path (each PDA create sinks 0.05 SOL into the authority PDA, so high-churn slots would drain the builder). **Update 8 Dec 08:13 WIB: 48 of 55 live markets are PDA-authority** (51 PDA-authority markets total: 48 live + 3 resolved via the program); **7 live markets are builder-authority** (15m/1h keeper slots). This corrects the ronde-8 claim of "0 live builder-authority" — the keeper 15m/1h slots are live builder-authority by design. The first PDA-authority 24h roll landed after the pre-merge 24h markets expired 7 Dec 19:52 WIB, so the ronde-4 caveat ("the next 24h roll is the first PDA-authority roll") is closed. See `programs/strikepulse-pda/` and `worker/pda.cjs`.
- **Resolver cadence (honest).** The workflow is scheduled every 5 min, but GitHub's free-tier scheduling lands runs ~hourly (verified: scheduled runs 11:44–20:36 UTC 7 Dec, ~1h apart, all success). Markets therefore resolve within ~1h of expiry; the resolver is idempotent and a manual `workflow_dispatch` is available. This is a GitHub scheduling limit, not a code issue.
- **Verify API works bare (fix ronde 6).** `GET /api/proof/<id>/verify` no longer demands the recorded values as query params: a bare call loads the stored proof server-side (VAA included) — before this fix it answered 400 even though the VAA was recorded in the proof, and a judge cannot paste an 844-char VAA through a URL tool. Explicit query params still win when all four are present and valid; push-based proofs honestly refuse exact-timestamp verification (same rule as the proof page). Tests 208 total (28 worker + 180 web), 208 pass, 0 fail, 0 skipped (verified from CI run 47955459583, head 0e4c832), `next build` green — verify live in production after this merge (Vercel auto-deploy).
- **Proof-page verdict on first paint (fix ronde 5).** `/proof/<id>` runs the live Hermes verification server-side at render time, so the FULL MATCH / PARTIAL / MISMATCH verdict is visible immediately — no click needed (verified live in production for #133979170113749: "FULL MATCH — live Hermes update agrees with the recorded proof", VAA matched). If the server-side check fails the page renders a neutral banner and the button starts idle; a failed check is never shown as a verdict. Push-based proofs are not exact-timestamp-checked (their price can lag Hermes per-second updates).
- **3 markets expired-unresolved — disclosed, not hidden.** The 3 earliest SOL markets (Dec 5, strikes 58/59/60) were created under a previous builder keypair, and `resolve_market` is authority-only, so only that keypair can resolve them. The 6 builder-authority markets that expired 21:36/21:40Z on 7 Dec were resolved by manual resolver run 47934195406 (8 Dec 05:35 WIB). Expired-unresolved is now 3: the 3 legacy permanent markets (the 3 that had just expired have since been resolved by the resolver). Their Hermes price window has also expired (permanent stale window), so they cannot be resolved by the current keeper either. The old keypair was searched for in all local files, all stored keypairs, and the Vercel env (6 Dec 20:29 WIB) and was not found.
- **Builder wallet `HJKWCM9SNnLrz6WDAt5YZfqpR5ZKFQbdSDCUMuFDJyvW`: 14.35 SOL** (verified live 8 Dec ~08:13 WIB via devnet RPC; 15.86 SOL after AL's 5 SOL faucet top-up ~05:03 WIB, minus ~1.51 SOL for market rolls/PDA funding). At the current burn (~0.19 SOL/hour average) the wallet funds the keeper for ~3.1 days — one more 5 SOL top-up keeps the demo live through judging (15 Dec). The public devnet RPC airdrop is closed (410), and the faucet website refuses AI agents, so the top-up needs a human claim at faucet.solana.com.
- **Pyth API key: INSTALLED.** The `PYTH_API_KEY` repo secret was added 6 Dec 18:50 WIB and verified present (`gh secret list`). The resolver passes it as Bearer authorization to Hermes, so the historical-price path runs: Hermes returns the exact price at `endTs` (+ VAA), and the guard accepts `publishTime` in `[endTs, endTs+120s]`. **VAA fix (ronde 4):** Hermes v2 carries the VAA only in `binary.data[0]` (requested with `&encoding=base64`) — the old code read the nonexistent `parsed[0].vaa`, so no proof ever carried a VAA before this branch. Proofs written since ronde 4 record the base64 VAA.
- **RPC: Helius devnet RPC (API key `StrikePulse-devnet`, Free plan) is set on Vercel (Production + Preview) since 4 Dec 2026, and as the repo variable `SOLANA_RPC_URL` (set 6 Dec 17:57 WIB, verified).** The GitHub Actions resolver reads it, so it no longer relies on the public devnet RPC (a 429 was seen in the 6 Dec 08:51 UTC run). The worker retries 429/blockhash errors (bounded, 3x). The 1-month free Developer plan is NOT claimed (Telegram @bradyowen — optional); OrbitFlare is NOT claimed.
- **Tests: 208 total (28 worker + 180 web), 208 pass, 0 fail, 0 skipped, re-verified from CI run 47955459583 (head 0e4c832).**
- **Video: v3-final PUBLIC — https://youtu.be/9L8jNTSxW8k (2:30, 7 Dec 2026 00:31 WIB).** Shows the live homepage, a funded live trade click, and a proof verified PARTIAL (price + publish time match, VAA not recorded — the pre-ronde-4 proof). **v4 RECORDED 7 Dec ~04:15 WIB (2:45, file in the project workspace, not committed to this repo — no hash published here, because the file is not in the repo and a hash cannot be re-verified from it):** clean re-cut (stale "Faucet relayer / PYTH_API_KEY not configured" clips removed), continuous live funded-trade click (7.97 YES, slot 530229027), and a FULL MATCH segment for PDA market #133979170113749. Not uploaded yet (parent uploads).

## Blockers — all cleared, 6 Dec 2026 evening

1. ✅ **Devnet SOL — CLEARED 6 Dec 19:50 WIB.** 20 SOL claimed from the devnet faucet; builder balance 15.87 SOL on 7 Dec 03:35 WIB (now 14.35 SOL — see Live status; top up once more at faucet.solana.com before judging ends 15 Dec). Market creation unblocked (one market costs ~0.027 SOL in rent; a PDA market costs 0.05 SOL extra into the authority PDA).
2. ✅ **Pyth API key — CLEARED 6 Dec 18:50 WIB.** `PYTH_API_KEY` installed as a repo secret and verified; the Hermes historical-price path runs. 85 markets resolved in one run after this.
3. ✅ **Video — CLEARED.** v3-final recorded and Public on YouTube (https://youtu.be/9L8jNTSxW8k, 2:30, 7 Dec 00:31 WIB). v4 recorded 7 Dec ~04:15 WIB (2:45, clean re-cut + FULL MATCH segment), not uploaded yet.
4. ✅ **On-chain PDA resolution authority — CLEARED 7 Dec 2026 (ronde 4).** Program deployed, 3 PDA markets resolved via `resolve_via_pda`, 2 with FULL MATCH VAA proofs.

What is still honestly missing (see "Honest limits" below): 0 organic users, the 3 permanently unresolved legacy markets, and 15m/1h markets still resolving via the keeper wallet (PDA covers 24h markets only, by design).

## Claims → evidence → status (verify it yourself)

| # | Claim | Evidence | Status |
|---|---|---|---|
| 1 | 234 of 292 markets resolved on-chain | `/api/markets` (live) + 227 `proofs/<marketId>.json` files for 234 resolved (4 legacy resolved without a committed proof file — legacy, resolve-time price unrecoverable, honestly disclosed; 3 recently resolved awaiting proof commit) + resolve tx signatures in each proof | ✅ Verified live 8 Dec 08:13 WIB |
| 2 | 85 markets resolved in a single keeper run | GitHub Actions run 47646554835, 5m 22s, 6 Dec 18:57 WIB | ✅ Verified in run log |
| 3 | Every resolution uses the real Pyth Hermes price at expiry, with VAA recorded since ronde 4 | `/api/proof/<id>` returns Hermes price + publish time + base64 VAA (from `binary.data[0]`); re-check at hermes.pyth.network | ✅ Verified (e.g. SOL 61.58723287 @ 1796581808 with VAA, proof `proofs/133979170113749.json`) |
| 4 | Stale prices never resolve a market | Guard in `apps/web/src/lib/resolve-guard.ts` (Hermes [endTs, endTs+120s], conf ≤5%); skips are logged | ✅ Verified in code + logs |
| 5 | Demo runs without a wallet | Burner wallet built in (1,000 mUSDC); homepage renders market list + proof links | ✅ Verified live |
| 6 | 221 tests (28 worker + 193 web), 221 pass, 0 fail, 0 skipped | `npm test` (28 worker + 193 web), CI on every push (run 47959830345, head 511daa9) | ✅ Verified 8 Dec 2026 |
| 7 | Demo video is public | https://youtu.be/9L8jNTSxW8k (2:30, v3-final) | ✅ Verified live |
| 8 | Devnet only, no mainnet funds at risk | Default cluster DEVNET; builder keypair is devnet-only | ✅ Verified in config |
| 9 | 3 earliest markets permanently unresolved | Authority-only `resolve_market` + expired Hermes window; old keypair not found (searched 6 Dec) | ⚠️ Known limit, documented above |
| 10 | PDA markets resolve on-chain via the program (not the keeper wallet) | `resolve_via_pda` txs: #133979170113749 `4dPBJFFkB6MgZ7qs…` + #61008603765455 `5Fb1ArxqWoCC3gFZ…` (finalized, err null; log `market … resolved via PDA`) | ✅ Verified on-chain 7 Dec 2026 |
| 11 | 0 organic users; 4 disclosed demo trades (4 burner wallets, 5 mUSDC each) | E2E + builder + demo trades disclosed as devnet demo; no wash trading | ⚠️ Known limit, disclosed |
| 12 | FULL MATCH proof exists (price + publish time + VAA) | `proofs/133979170113749.json` + `proofs/61008603765455.json` — VAA payload decoded locally matches the proof; on-chain `PriceUpdateV2` account matches too | ✅ Verified three ways 7 Dec 2026 |
| 13 | Blink — real Solana Action builds a devnet pm-AMM swap for Phantom/Solflare to sign | `GET /api/actions/trade` (ActionGetResponse, live markets) + `POST` returns a real unsigned swap tx; `/actions.json` (Blink detection); POST is resilient to devnet RPC rate-limiting (retry + fallback RPC devnet.rpcpool.com, round 10) — 5/5 POST 200 live; CI 47955387276 (live devnet test + retry/fallback tests) | ✅ Verified live 8 Dec 07:38 WIB |
| 14 | Liquidations feed — real CEX perps liquidations, OKX live, Binance fallback, in-memory last-known-good cache | `GET /api/liquidations` → 30 items (OKX, live); `source: okx`, `stale: false`; Binance 451 geo-block from Vercel US (reported honestly); cache is in-memory last-known-good — Vercel KV/Blob not yet provisioned (homepage copy corrected round 10, was wrongly "cached persistently") | ✅ Verified live 8 Dec 07:45 WIB |
| 15 | 2nd mainnet venue (Jupiter) + on-chain oracle exposed live | `GET /api/venues` — Jupiter mainnet vs Pyth devnet per asset + spread (SOL +0.175%, BTC +0.169%); ETH has no Jupiter-priced mint, so its second-venue price comes from CoinGecko (mainnet, keyless, labelled `coingecko`); Phoenix unavailable (no free public REST endpoint, reported honestly); `GET /api/oracle` — on-chain Pyth PriceUpdateV2 (account, slot, publishTime) | ✅ Verified live 8 Dec 07:45 WIB |
| 16 | Homepage shows the liquidations feed + Blink | `GET /` renders the LiquidationsFeed section + Blink mention in How it works; CI 47933050698 (head e936ee3) success | ✅ Verified live 8 Dec 05:26 WIB |
| 17 | Perps leg — live OKX perps snapshots (mark price, funding, OI) + hedge simulator (labelled simulation) | `GET /api/perps` → live prices verified ±0.02% vs OKX direct (round 10 fixed a frozen-cache bug: Next.js Data Cache served the first OKX snapshot forever; now `cache: "no-store"`); hedge simulator is math-only, labelled simulation, no real positions | ✅ Verified live 8 Dec 07:44 WIB |

**Verify it yourself:** Program ID `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` (devnet). Pick any resolved market at https://strikepulse.vercel.app, open its Proof link (`/proof/<marketId>` or `/api/proof/<marketId>`), and check: the Hermes price and `publish_time` against hermes.pyth.network for that feed at `endTs`, the resolve transaction signature on Solscan (devnet), and the on-chain receipt. The proof file is also committed at `proofs/<marketId>.json`.

## Honest limits

- **3 markets can never resolve** (SOL Dec 5, strikes 58/59/60): previous builder keypair + expired Hermes window. Documented in "Live status", not hidden.
- **PDA authority covers 24h markets only (by design).** Each PDA create sinks 0.05 SOL into the authority PDA, so the high-churn 15m/1h slots stay on the legacy keeper path (a full PDA roll would cost ~18 SOL/day and drain the builder in a day; 24h costs 0.15 SOL/day). The keeper never moves a builder-authority market to the PDA (pm-AMM has no `transfer_authority`).
- **The PDA push fallback has a narrow window.** `resolve_via_pda` needs a `PriceUpdateV2` with `publish_time` in `[endTs, endTs+120s]`. The reliable path posts our own VAA from Hermes (works at any later time); the push fallback only works when the keeper runs inside that 120s window. Two PDA markets stranded on the push path in testing before the VAA path landed — both were later resolved via VAA.
- **0 organic users:** all activity is E2E + builder + 4 disclosed demo trades (4 burner wallets, 5 mUSDC each, devnet demo). No wash trading, no claimed users.
- **Devnet only.** Nothing here touches mainnet funds. The mainnet Phantom/Solflare mode in "What it does" is a wallet-adapter option in the code, not the deployed demo.

## Trust model (honest — how resolution can and cannot be trusted)

New 24h markets are created under the **`strikepulse_pda` program's authority PDA** and resolve **on-chain via `resolve_via_pda`**: anyone may call it, but the program itself is the signer of the CPI into pm-AMM `resolve_market`, and it only resolves from a Wormhole-verified Pyth `PriceUpdateV2` whose `publish_time` is inside `[endTs, endTs+120s]`, whose feed matches the market, and whose confidence is ≤5% of the price. The price is compared to the strike **on-chain** from the `MarketConfig` stored at creation. That is the same enforcement the rival PDA entries have.

15m/1h markets (and all markets created before ronde 4) still resolve via the **keeper wallet**: it reads the official Pyth price at a market's `endTs`, publishes the proof, and calls `resolveMarket`. For those, what makes resolution verifiable is:

1. **Every resolution publishes a public proof** (`proofs/<marketId>.json`, also at `/api/proof/<id>` and `/proof/<id>`): the Pyth price, its publish time, the VAA (Hermes, recorded since ronde 4) or the sponsored push account + slot (on-chain fallback), the resolve transaction, and step-by-step re-verification instructions. PDA-VAA proofs additionally record the `PriceUpdateV2` account, which stays on-chain as a permanent audit record (the keeper does not close it).
2. **Guard before every resolve** (`apps/web/src/lib/resolve-guard.ts`, mirrored in `worker/resolver-lib.cjs`): a market is resolved only if the Pyth price is fresh around `endTs` (Hermes: publish time within [endTs, endTs+120s]; on-chain push: within [endTs−900s, endTs+300s]) and the confidence interval is ≤5% of the price. A stale or low-confidence price is **skipped, never resolved** — the skip and its reason are logged. The proof always records which source was used, never silently substituting one for the other.

## Tests (208 total: 28 worker + 180 web — 208 pass, 0 fail, 0 skipped; re-verified from CI run 47955459583, head 0e4c832)

```bash
npm test   # worker tests (node:test) + web suite (tsx --test)
```

- **221 tests total (28 worker + 193 web), 221 pass, 0 fail, 0 skipped:** swap math (`quoteSwap` all 6 directions, 2% fee, L_eff decay), market naming/parsing, Pyth feed IDs + PDA derivation (SOL/BTC/ETH/USDC vectors reproduced exactly; JUP derived), PriceUpdateV2 decoding, USDC unit conversions, resolve-guard windows (Hermes +120s, push −900s/+300s, conf ≤5%), PDA authority integration (derivations vs live devnet proof market 900001, VAA extraction from `binary.data[0]`, resolve-window boundaries, stable-first push candidates, `0x` feed-id keys, Anchor 0.31 async `.instruction()`), Hermes URL/parse/compare honesty rules, burner funding (relayer fallback when the faucet succeeds with 0 SOL), bare-verify fallback (stored-proof server-side load, explicit params win, push proofs refuse exact verification), liquidations (OKX/Binance normalisation, source-2 fallback, cache serve), Blink (input validation, GET shape, live devnet unsigned-tx build, icon + 5 markets + amount presets, RPC resilience — retry + fallback RPC, ATA batching), venues/oracle (Jupiter v3 normalisation, spread, PriceUpdateV2 mock reads, CoinGecko ETH fallback), perps (OKX perps snapshot normalisation, hedge math, simulator, cache no-store so prices are live), Blink CORS (preflight + headers + retry), vault-id BigInt (vaultId > 2^53 renders via toString), LVR units (raw micro-units divided by 1e6), liquidations ctVal (BTC 0.01 / ETH 0.1 / SOL 1).
- **CI:** `.github/workflows/test.yml` runs `npm test` + `npm run web:build` on every push/PR.
- The test count above is the count the suite actually reports — if you re-run `npm test` from a clean clone and get a different number, the README is out of date, not the suite.

## What it does

1. **Rolling binary price markets (15 min / 1 hr / 24 hr)** for SOL, BTC, ETH — e.g. "SOL > $X at HH:MM UTC?" — created and resolved automatically 24/7, no operator. Minimum on-chain duration: 300 seconds.
2. **Verifiable Pyth Hermes Auto-Resolver** — fixes PREDICT's #1 weakness (centralized/manual resolution). At a market's `endTs` the resolver fetches the official Pyth price update (price + VAA), publishes it as a public audit proof (`proofs/<marketId>.json`, re-verifiable at hermes.pyth.network), then calls `resolveMarket` on-chain automatically.
3. **Perps-vs-pm-AMM Payoff & Dynamic Liquidity Visualizer** — a trading panel showing "Max loss = stake, no liquidation, no funding" + implied-probability comparison + live Dynamic Liquidity `L_eff = L_0 * sqrt(T - t)` and pool LVR estimates.
4. **Dual-Mode Onboarding** — (a) Devnet 1-Tap Burner Wallet (PREDICT `burner.ts`, auto-funded 1,000 mUSDC + 0.02 SOL; judges trade → wait for auto-resolve → `claimWinnings` without switching Phantom networks); (b) Mainnet Phantom/Solflare (real USDC, same Program ID, for PREDICT Traction metrics).
5. **Crowd-Seeded Custom Strikes (Commitment Vaults)** — PREDICT `createVault` primitive: users propose custom strikes and crowd-fund the initial liquidity.
6. **Blink / Solana Action** — `GET /api/actions/trade` returns a real Action (pick a live market, side, amount); `POST` builds a real devnet pm-AMM swap transaction for Phantom/Solflare to sign. No mock, no simulation — the wallet signs a real swap. Detected via `/actions.json`. POST is resilient to devnet RPC rate-limiting (retry + fallback RPC, round 10) — 5/5 POST 200 verified live.
7. **Liquidations feed + 2nd venue + on-chain oracle** — `/api/liquidations` streams real CEX perps liquidations (OKX live, Binance fallback, in-memory last-known-good cache — KV/Blob not yet provisioned); `/api/venues` compares Jupiter mainnet vs Pyth devnet prices per asset (spread shown; ETH's second-venue price comes from CoinGecko — no wrapped-ETH mint returns a Jupiter v3 price, verified 8 Dec 2026; Phoenix has no free public REST endpoint, reported honestly); `/api/oracle` reads the Pyth PriceUpdateV2 account straight off-chain (account, slot, publishTime, conf). All mainnet data is read-only reference; the demo stays devnet.
8. **Perps leg** — `/api/perps` streams live OKX perps snapshots (mark price, funding rate, open interest for SOL/BTC/ETH) + a hedge simulator (math-only, honestly labelled simulation — no real positions opened). Prices are live (round 10 fixed a frozen-cache bug where Next.js served the first OKX snapshot forever).

## Why this wins

- pm-AMM is mathematically optimal for Gaussian random-walk assets like `price minus a strike` (Paradigm paper, predict-pm-amm.dev §2 & §7). We deliberately do NOT build one-off surprise-event markets (elections/disasters).
- It bridges "Perps" + "Prediction Markets" — resonates with Phoenix (Perps) and World (Prediction/Perps) judges, echoing Stocklana winner Roster Finance (leverage without margin-liquidation risk).
- A 5–15 minute demo loop: judges experience create → trade → Pyth auto-resolve → claim in one visit.
- Resolution is rule-based and publicly provable per market — no self-resolution: the price comes from Pyth Hermes, the guard enforces freshness, and every resolution carries a public proof.

## Stack

| Layer | Tech |
|---|---|
| Frontend | Next.js 14 + React 18 + TypeScript + Tailwind + `@pm-amm/sdk` 0.2.0 + `@solana/web3.js` + `@anchor-lang/core` + `@solana/spl-token` + `@solana/wallet-adapter-react` (deploy: Vercel) |
| On-chain PDA program | Anchor 0.31.1 (Rust) — `programs/strikepulse-pda/` (`AnZbjPsfLPwvpecNyPq38PanDQ2VUBxpdxA4XPMZG4Wh`, devnet): `create_market` (CPI to pm-AMM `initialize_market` under the authority PDA) + `resolve_via_pda` (permissionless, Wormhole-verified Pyth `PriceUpdateV2` in `[endTs, endTs+120s]`) |
| Backend & Oracle Verifier | **TypeScript** — Vercel API routes (`/api/roll`, `/api/resolve`, `/api/markets`, `/api/proof/[id]`) + Node CJS worker (`worker/resolver.cjs` + `worker/pda.cjs`). See "Deviation from the original spec" below. |
| Scheduler | GitHub Actions every 5 min (`.github/workflows/resolver.yml`) — the VM is ephemeral and Vercel Hobby crons only run daily |
| On-Chain Signer Worker | Node.js **CJS** (must be CJS — `@anchor-lang/core` is CJS; Node ESM fails to import `BN`) using `PmAmmClient.fromProvider` for `send.createMarket` & `send.resolveMarket`, plus `@pythnetwork/pyth-solana-receiver` 0.17.0 for VAA posting and `@coral-xyz/anchor` 0.31.1 for the PDA program client |
| RPC | **Helius devnet RPC (`StrikePulse-devnet` key, Free plan)** — live on Vercel (Production + Preview) since 4 Dec 2026. Developer plan (free month) NOT claimed yet (Telegram @bradyowen); OrbitFlare NOT claimed. Batched reads (`fetchMarkets`), poll ≥ 15 s |

### Deviation from the original spec (documented, not hidden)

The original BUILD-SPEC planned a Python + FastAPI backend. That was replaced with TypeScript (Vercel API routes + the Node CJS worker) because there is **no persistent Python host available** in this environment (the build VM is replaced about hourly; Vercel Hobby cron only runs daily, which cannot drive a 15-minute rolling market). The Pyth verifier + audit-proof function is fully preserved — only the language changed. The Python scaffold in `apps/api/` remains in the repo as a local-only reference implementation and is **not used in deployment**; the live backend is TypeScript.

## Key on-chain constants

- **Program ID:** `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` (IDENTICAL on devnet & mainnet — a wrong mint/RPC can burn mainnet funds; config is split strictly, default is DEVNET)
- **Devnet mock USDC:** `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`
- **Mainnet real USDC:** `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`
- **Pyth feeds:** SOL `ef0d8b6f…`, BTC `e62df6c8…`, ETH `ff61491a…`, JUP `0a0408d6…` (full IDs in `apps/web/src/lib/pyth.ts`). **JUP feed is configured but no JUP market exists yet** — JUP markets are enabled only after the first SOL/BTC/ETH end-to-end run succeeds.

## Repository layout

```
strikepulse/
├── apps/
│   ├── web/        # Next.js frontend + Vercel API routes (deploy: Vercel)
│   ├── api/        # Python FastAPI reference implementation (NOT used in deployment)
│   └── signer/     # Node.js CJS signer worker scaffold (createMarket / resolveMarket)
├── programs/
│   └── strikepulse-pda/  # Anchor program: PDA authority + resolve_via_pda
│       ├── src/lib.rs
│       ├── Cargo.toml
│       └── idl/strikepulse_pda.json
├── worker/
│   ├── resolver.cjs  # Rolling markets + Pyth auto-resolver (GitHub Actions)
│   └── pda.cjs       # PDA program client: create/resolve via PDA, VAA posting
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
