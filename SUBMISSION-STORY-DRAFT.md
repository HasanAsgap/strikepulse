# SUBMISSION STORY — StrikePulse (DRAFT, internal)

> Status: DRAFT — ditulis 4 Des 2026, sebelum market live pertama.
> **Update 5 Des 2026 12:20 WIB: semua angka live E2E sudah diisi dan
> diverifikasi ulang terhadap `proofs/e2e-22914418781794.json` — cocok 100%
> (market #22914418781794, 5 tx devnet, semua FINALIZED on-chain, err null).
> **Update 6 Des 2026 00:52 WIB: `/api/proof/<id>` + `/proof/<id>` SUDAH LIVE
> (commit 355d561 — proof dibaca dari GitHub raw karena Vercel tidak
> membawa `proofs/`; diverifikasi live 200 untuk ke-4 proof).
> SISA TERBUKA: URL video pitch + video teknis.
> **JANGAN SUBMIT DENGAN PLACEHOLDER.** Semua angka live sudah diisi; yang
> masih terbuka hanya URL video (lihat SISA TERBUKA di atas). Aturan
> CLAIM-PROOF: angka yang tidak bisa dibuktikan dari sumber live TIDAK
> ditulis di submission final.
> Target submit: **7 Des 2026** (bukan mepet 8 Des 21:00 UTC).

## Judul

**StrikePulse — Zero-Liquidation Rolling Crypto Price-Strike Markets with Verifiable Pyth Auto-Resolution**

## Tagline

Trade the move, not the margin call: rolling SOL/BTC/ETH/JUP price-strike
markets on Solana where max loss is your stake — no liquidation, no funding —
and every market resolves itself from the official Pyth price, with a public
proof anyone can re-verify.

## Cerita (draf — isi angka live setelah M1)

### Masalah

Perpetuals liquidate traders on wicks. Prediction markets are slow,
manual, and their resolution is a trusted committee. A trader who wants a
short, bounded bet on "SOL closes above $X in 15 minutes" has no clean venue:
perps punish them with liquidation, and existing prediction markets resolve
by hand, days later, with no proof.

### Kenapa pm-AMM (bukan order book / LMSR / CPMM)

The pm-AMM is mathematically optimal for Gaussian random-walk assets like
`price minus a strike` (Paradigm, predict-pm-amm.dev §2 & §7): it prices
the outcome from the same Gaussian the price itself follows, with dynamic
liquidity `L_eff = L_0 * sqrt(T - t)` that tightens as expiry approaches.
Order books are empty at 15-minute horizons; LMSR/CPMM misprice
time-decaying binaries. We deliberately do NOT build one-off surprise-event
markets (elections, disasters) — the pm-AMM is wrong for those, and we say so.

### Produk hari ini

- **Rolling grid 3 aset × 3 durasi** (SOL/BTC/ETH × 15 mnt / 1 jam / 24 jam;
  JUP dikonfigurasi, aktif setelah run E2E pertama) — market baru dibuat dan
  diselesaikan otomatis oleh GitHub Actions (jadwal tiap 5 menit; aktual
  ~45 menit per run yang teramati 5 Des — GitHub menunda cron), tanpa operator.
- **Verifiable Pyth auto-resolution:** saat market berakhir, resolver mengambil
  harga resmi Pyth dari sponsored push feed on-chain (feed account + slot +
  publishTime dicatat apa adanya di proof), menerbitkan proof publik
  (`proofs/<id>.json`, `/proof/<id>`, `/api/proof/<id>`) — isinya: harga,
  feed account, dan transaksi resolve — lalu memanggil
  `resolveMarket`. Guard menolak resolve bila harga basi atau confidence >5%.
  Hermes + VAA adalah upgrade masa depan bila ada Pyth API key; hari ini
  TIDAK ADA VAA di proof mana pun, dan kami tidak mengklaimnya.
- **Payoff & liquidity visualizer:** max loss = stake, tanpa likuidasi, tanpa
  funding; perbandingan implied probability vs spot; grafik `L_eff` live.
- **Dual-mode onboarding:** burner wallet 1-tap (devnet, 1.000 mUSDC) dan
  Phantom/Solflare mainnet (Program ID sama).
- **Commitment Vaults:** crowd-seeded custom strikes via `createVault`.

### Bukti live — E2E LULUS PENUH 5 Des 2026 11:38 WIB (devnet)

Sumber: `proofs/e2e-22914418781794.json` (selesai 2026-12-05T04:38:54Z;
builder HJKWCM9SNnLrz6WDAt5YZfqpR5ZKFQbdSDCUMuFDJyvW; faucet 2,5 SOL
diklaim AL via ALDI19999; durasi run 10,3 menit; Program ID
GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y). Semua tx di bawah ini devnet —
link Solscan pakai `?cluster=devnet`. Semua tx terverifikasi FINALIZED
on-chain (getSignatureStatuses, err null).

- Demo: https://strikepulse.vercel.app
- Market live pertama: market #22914418781794 "SOL > 57.00 @ 2026-12-05T04:38:40Z",
  PDA 9Xt7cHQPVPkRHhZhNssSA8iA6Q3yrvtoHJdFUdirvp8k, strike $57,
  tx create https://solscan.io/tx/bNpSv73iG7JbMfvJcKwHCj56qXTCCpptXQeWRQFuswqTFhKmJCRRhbwWDWb9mh4F3ZAgrzz5rV1RqdD2xfnyQPz?cluster=devnet
- Trade pertama: swap YES 5 mUSDC → 9.135.490 (fee 100.000),
  https://solscan.io/tx/2wrnfYeK24ZSMtLaTAyDo2NdGU8aHN12QSULH2JFLwUgSCSauCoKsmU6cWBXTkW3dhhqMqUz5upKau4zyr3iaDYW?cluster=devnet ;
  swap NO 5 mUSDC → 10.447.988 (fee 100.000),
  https://solscan.io/tx/4FSAF8PEZDMHVN2bMXsvveGQc6VfuvF6b81t2hsd2F3mfdh2yMhfoX8n9Suvheki1JkDv1GKyvaxsBpHLRdwEL9Z?cluster=devnet
- Resolve + proof pertama: resolve YES @ harga Pyth 57,04095095
  (publishTime 1796445321, feed 7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE),
  https://solscan.io/tx/3eFD2P2xR4T8N13YPjkdKRVpqamhvAeucyeGn772LwRKsoLXNVWFu6Pd8dAKz8ncPsqMPBah1A5eRRfg9KLqs1ym?cluster=devnet ;
  proof file `proofs/e2e-22914418781794.json` — halaman `/proof/<id>` dan
  `/api/proof/<id>` SUDAH LIVE untuk market ini (verifikasi 6 Des 00:51 WIB,
  HTTP 200, harga 57.04095095, side YES).
- Klaim pertama: claimWinnings
  https://solscan.io/tx/Y24ZLYDwhZdcUwoKk7idJhC85UYc63iiaJcpcb3tmAtWFo6BVtmVwTpXRauA8e3LRz9DUb6mCGaRvWvcKZKK3pd?cluster=devnet
- Traction (jujur, apa adanya): 0 user / 0 trade organik — E2E di atas adalah
  satu-satunya trade sejauh ini. Market sudah bertambah: 86 market on-chain
  per 5 Des 2026 ~17:53 UTC (SOL 37 / ETH 25 / BTC 24, via `/api/markets`
  live), 7 sudah resolved — 4 di antaranya punya proof publik
  (`/api/proof/<id>`), 3 resolved awal (04:30–05:11 UTC, SOL > 57) belum
  punya file proof karena harga Pyth saat itu tidak bisa direkonstruksi
  tanpa Pyth API key; resolve tx mereka terverifikasi on-chain (lihat
  catatan 6 Des di bawah). Menangkan lewat Main Track, bukan traction.
- Video pitch (≤3 mnt): belum direkam — direkam dari tx live di atas, URL
  diisi sebelum submit 7 Des 2026.
- Video teknis (≤5 mnt): belum direkam — direkam dari tx live di atas, URL
  diisi sebelum submit 7 Des 2026.

### Beda dari 3 "Strike" lain + PredictPulse

Tiga rival bernama "Strike" semuanya "price markets that settle themselves
from Pyth" — StrikePulse membedakan diri dengan **grid rolling 3 aset × 3
durasi** (terluas di lane: Strike/VladimirRadev hanya SOL per jam;
Pulse hanya SOL 15 mnt), **Commitment Vaults** (custom strike crowd-seeded),
**payoff & dynamic-liquidity visualizer**, dan **proof Pyth publik per market**
(harga, feed account, dan transaksi resolve — bukan sekadar klaim "verifiable").

Vs PredictPulse (rival terkuat, 9/10): mereka unggul di konsensus multi-oracle
dan dual collateral — kami menjawab dengan grid durasi 24 jam yang mereka
tidak punya, proof page per market, dan guard resolve yang dipublikasikan.
Vs Strike–VladimirRadev / predestinator (otoritas PDA, 8/10): otoritas PDA
mereka lebih trustless daripada keeper wallet kami — kami mengakuinya jujur
di README ("Trust model") dan menjawab dengan proof publik + guard + jalur
upgrade PDA yang didokumentasikan.

### Trust model (jujur — sama seperti README)

Resolver kami adalah keeper wallet (bukan PDA). Setiap resolusi menerbitkan
proof publik yang bisa diverifikasi ulang, dan guard menolak harga basi /
confidence lebar. PDA authority adalah upgrade yang didokumentasikan, bukan
klaim yang sudah ada.

### Link

- Demo: https://strikepulse.vercel.app
- Repo: https://github.com/HasanAsgap/strikepulse
- Video pitch: belum direkam (URL diisi sebelum submit 7 Des 2026)
- Video teknis: belum direkam (URL diisi sebelum submit 7 Des 2026)

### Built with

Next.js 14, TypeScript, Tailwind, @pm-amm/sdk 0.2.0, @solana/web3.js,
Pyth sponsored push feed on-chain, GitHub Actions, Vercel.
