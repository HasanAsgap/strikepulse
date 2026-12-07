# BUILD-SPEC — StrikePulse (Solana Perps & Prediction Markets Hackathon)

> Sumber: riset Neon xhigh 1 Des 2026 (`research/riset-neon-output.txt`, 197 baris).
> Vonis juri Neon: **NO-GO paralel 2–5 Des / CONDITIONAL GO 6–8 Des** (skor peluang 3,5/10; kelayakan teknis 7,5/10; Main Track 2,0/10; PREDICT 4,0/10).
> **Jadwal build: 6–8 Des 2026** (setelah Zyrelyx submit 6 Des). Submit sebelum **9 Des 04:00 WIB** (8 Des 21:00 UTC).
> Deadline ini dari data resmi server (update 30 Nov 22:50 UTC) — **WAJIB verifikasi ulang banner countdown resmi setelah launch 1 Des 20:30 WIB**.
>
> **KOREKSI HADIAH (terverifikasi live 3 Des 2026, hackathons.solana.com): Main Track sekarang $50.000 total, 6 tempat berbayar — 1st $9.900, 2nd $9.000, 3rd $8.500, 4th $8.000, 5th $7.500, 6th $7.100 — BUKAN $100.000/3 tempat seperti riset 1 Des. Ini memperbaiki peluang masuk tempat berbayar (6 kursi, bukan 3). Juri Main Track: Solana Foundation + World + Phoenix + Solflare (baru). Bounty baru: Helius — 1 bulan Developer plan gratis (klaim: daftar dashboard.helius.dev + pesan Brady @bradyowen di Telegram) sebagai alternatif OrbitFlare. Build DILANJUTKAN 3 Des 08:05 WIB atas perintah eksplisit AL ("semua project besar wajib submit") — go-ahead melewati security notice git clone.**

## Identitas proyek
- Nama: **StrikePulse**
- Tagline: "Zero-Liquidation Rolling Crypto Price-Strike Markets dengan Verifiable Pyth Auto-Resolution di atas PREDICT pm-AMM"
- Repo: https://github.com/HasanAsgap/strikepulse (PUBLIK — wajib untuk bounty PREDICT)
- Nama: HASAN ASGAP, email: aldyfitry67@gmail.com (jangan pernah FITHRIYAH / masaldie71@gmail.com)

## Konsep (Dual-Track: Main Track $50K + Bounty PREDICT $1K)
Satu produk consumer-grade di atas `@pm-amm/sdk` (0 Rust) yang kuat di mata juri Main Track sekaligus memenuhi semua syarat teknis bounty PREDICT.
> **KOREKSI (3 Des 2026, terverifikasi live): Main Track $50.000 total, 6 tempat berbayar (1st $9.900, 2nd $9.000, 3rd $8.500, 4th $8.000, 5th $7.500, 6th $7.100). Juri: Solana Foundation + World + Phoenix + Solflare.**

### Fitur inti (MVP)
1. **Rolling binary price markets (15 mnt / 1 jam / 24 jam)** untuk SOL, BTC, ETH — mis. "SOL > $X pada HH:MM UTC?" — dibuat & diselesaikan otomatis 24/7 tanpa operator. (Batas minimum durasi on-chain: 300 detik.)
2. **Verifiable Pyth Hermes Auto-Resolver** — menjawab kelemahan #1 PREDICT (centralized/manual resolution without oracle, predict-pm-amm.dev §7). Backend tarik bukti harga resmi + VAA timestamp dari Pyth Hermes tepat pada `endTs`, tampilkan audit proof yang bisa diverifikasi publik di UI, lalu signer worker panggil `resolveMarket` otomatis on-chain.
3. **Perps-vs-pm-AMM Payoff & Dynamic Liquidity Visualizer** — panel trading "Max loss = modal beli, tanpa harga likuidasi, tanpa funding rate" + pembanding probabilitas tersirat pm-AMM vs harga spot/perp live + grafik live Dynamic Liquidity `L_eff = L_0 * sqrt(T - t)` & estimasi LVR pool.
4. **Dual-Mode Onboarding** — (a) Devnet 1-Tap Burner Wallet (kit resmi PREDICT `burner.ts` + `useBurnerWallet.ts`, auto-isi 1.000 mUSDC + 0,02 SOL; juri langsung trade → tunggu auto-resolve → `claimWinnings` tanpa pindah jaringan Phantom); (b) Mainnet Phantom/Solflare (real USDC, Program ID sama, untuk metrik Traction PREDICT).
5. **Crowd-Seeded Custom Strikes (Commitment Vaults)** — primitif `createVault` PREDICT: pengguna usulkan strike kustom & crowd-fund likuiditas awal.

### Kenapa konsep ini
- pm-AMM optimal secara matematis untuk aset Gaussian random walk seperti `price minus a strike` (Paradigm paper + predict-pm-amm.dev §2 & §7); kurang optimal untuk kejadian kejutan satu kali (pemilu/bencana) — jadi JANGAN buat market pemilu/bencana.
- Menjembatani "Perps" + "Prediction Markets" — resonansi ke juri Phoenix (Perps) & World (Prediction/Perps); menggema pola juara 1 Stocklana (Roster Finance: leverage tanpa risiko margin liquidation).
- Siklus demo 5–15 menit: juri alami create → trade → Pyth auto-resolve → claim dalam 1 kunjungan.

## Stack (100% dikuasai, 0 Rust)
- **Frontend:** Next.js + React + TypeScript + Tailwind + `@pm-amm/sdk` + `@solana/web3.js` + `@anchor-lang/core` + `@solana/spl-token` + `@solana/wallet-adapter-react` + `useBurnerWallet` + `pm-amm-helpers.ts` (deploy Vercel).
- **Backend & Oracle Verifier:** Python + FastAPI (scheduler market rolling, penarik Pyth Hermes price feed + penyimpanan proof audit resolusi, API metrik pool/volume/implied-probability vs spot/perp, SQLite/PostgreSQL).
- **On-Chain Signer Worker:** Node.js/TypeScript **CJS** (wajib CJS — `@anchor-lang/core` berbasis CJS; Node ESM gagal import `BN`) memakai `PmAmmClient.fromProvider` untuk `send.createMarket` & `send.resolveMarket`.
- **RPC:** OrbitFlare Developer Plan gratis 7 hari (klaim: daftar orbitflare.com → gabung Discord → support ticket berisi email akun + "Perps and Prediction Markets"). JANGAN pakai public devnet RPC (sering 429 saat juri demo) — pakai OrbitFlare + batched reads (`fetchMarkets`).

## Referensi teknis wajib dibaca build agent
- https://predict-pm-amm.dev/hackathon.md (panduan hackathon resmi PREDICT)
- https://predict-pm-amm.dev/llms.txt (spesifikasi SDK, program ID, mint)
- https://www.paradigm.xyz/writing/pm-amm (paper pm-AMM)
- Program ID: `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` (IDENTIK di devnet & mainnet — hati-hati salah mint/RPC bisa bakar dana mainnet)
- Devnet mock USDC: `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`
- Mainnet real USDC: `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`

## Jebakan teknis (WAJIB dihindari — dari riset)
1. **Mismatch satuan USDC:** `send.createMarket` / `depositLiquidity` pakai satuan manusia (50 = 50 USDC); `send.swap` & `send.redeemPair` pakai raw 6-desimal (5_000_000 = 5 USDC).
2. **SlippageExceeded (6007):** JANGAN pakai `estimateSwapOutput` (tidak hitung fee 2% & tidak update accrual `L_eff` dari `lastAccrualTs` ke `now` — meleset +15–80% di market yang sempat idle). **WAJIB pakai `quoteSwap()` dari `pm-amm-helpers.ts`.**
3. **Dua salinan `@solana/web3.js`** merusak `PublicKey instanceof` — pastikan satu salinan. Next.js aman (Vite butuh Buffer polyfill).
4. **Mainnet/Devnet:** Program ID identik di kedua cluster — pisahkan konfigurasi mint/RPC dengan tegas; default ke DEVNET; mainnet hanya bila eksplisit diaktifkan.
5. **RPC 429:** pakai OrbitFlare + batched reads; jangan andalkan public RPC.

## Aturan main (diskualifikasi / skor 0 bila dilanggar)
- **Transaksi NYATA ke Program ID di atas** — tidak ada mock / simulasi off-chain. Juri bisa audit repo via MCP.
- **JANGAN wash trading** (memutar transaksi antar wallet sendiri untuk menggelembungkan traction) — mudah dilacak di Solscan, langsung diskualifikasi.
- **Repo PUBLIK** (wajib untuk PREDICT; juga memudahkan audit juri Main Track).
- **Original work** — kode inti orisinal untuk hackathon ini; library/komponen open-source boleh bila diungkapkan jelas.
- **Submit:** tekan **Submit Project** (bukan hanya Save Draft) sebelum 8 Des 21:00 UTC; bisa edit (Save changes) sampai deadline. 1 submission per akun/tim.
- **Wallet Solana wajib ditautkan** (Phantom/Solflare/Backpack, mendukung `solana:signMessage`) — form submit memblokir bila belum ada wallet.
- **PREDICT $1.000 adalah INVESTASI, bukan grant** (+ dukungan raise s.d. $25.000 di Backable; panitia boleh tidak memilih pemenang sama sekali). Jangan klaim sebagai hadiah tunai.

## Kriteria penilaian Main Track (dari Stocklana, platform sama)
Pertanyaan utama juri: "Could this be a real app that people will actually use?"
1. Real user & real problem. 2. Working end-to-end demo. 3. Reason it belongs on Solana. 4. Quality of execution.
- Penilaian 2 ronde: Ronde 1 skor tunggal 1–10 + catatan (juri inspeksi repo via MCP — kualitas kode, arsitektur, README sangat berpengaruh); Ronde 2 panel juri memeringkat finalis (Juara 1/2/3).
- Juri: Solana Foundation + World (world.xyz) + Phoenix (phoenix.trade).
- Empiris Stocklana: 5/5 pemenang Main Track punya live demo URL berjalan — demo live praktis wajib.

## Jadwal build (6–8 Des, setelah Zyrelyx submit 6 Des)
- 6 Des: scaffold + integrasi `@pm-amm/sdk` + market rolling + burner wallet (devnet end-to-end).
- 7 Des: Pyth auto-resolver + visualizer + polish + video pitch (≤3 mnt) + technical video (≤5 mnt) + README.
- 8 Des: uji judge-run dari clone bersih + submit (target 8 Des malam WIB, sebelum 9 Des 04:00 WIB). JANGAN mepet deadline.
- Registrasi (butuh AL — wallet Solana): https://hackathons.solana.com/hackathons/perps-and-prediction-markets/register — Team Name kosongkan (solo). Submit: .../submit (wizard 5 langkah).

## Yang butuh AL (satu paket, jangan diganggu berkali-kali)
1. Wallet Solana pribadi (Phantom/Solflare/Backpack) untuk registrasi + submit + payout USDC — alamat & username apa?
2. Siap KYC (KTP/Paspor) + W-8BEN bila menang Main Track?
3. Sikap terhadap skema investasi PREDICT $1K + Backable (terima/tolak)?
4. Modal mainnet seed (~$50–100 USDC + ~0,2 SOL) + saluran distribusi (X/Telegram) untuk traction organik? (Opsional — devnet saja sudah cukup untuk Main Track; mainnet hanya bila mengejar Traction PREDICT.)
5. Kontak juri ("How can judges reach you?") — Telegram/email apa? Bersedia rekam pitch/demo video ≤3 mnt?
6. Email + Discord untuk klaim OrbitFlare Free RPC; akun Vercel untuk deploy.
7. Konfirmasi jadwal: build 6–8 Des (setelah Zyrelyx) — setuju atau tetap mau paralel 2–5 Des?
