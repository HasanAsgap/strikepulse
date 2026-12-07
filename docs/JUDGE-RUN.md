# JUDGE-RUN — StrikePulse (checklist verifikasi fresh)

> Gerbang wajib sebelum submit (AL, 4 Des 2026): verifikasi dari CLONE
> BERSIH — tes & build DIJALANKAN, bukan dicocokkan teks. Angka yang tidak
> tahan uji fresh JANGAN ditulis di README/submission.
> Target submit: **7 Des 2026**. JANGAN mepet 8 Des 21:00 UTC.

## Langkah (jalankan persis seperti juri: clone bersih, tanpa cache lokal)

```bash
# 1. Clone bersih (repo publik — juri tidak punya akses lokal kita)
rm -rf /tmp/strikepulse-judge-run
git clone https://github.com/HasanAsgap/strikepulse /tmp/strikepulse-judge-run
cd /tmp/strikepulse-judge-run
git log --oneline -1          # catat HEAD yang diuji

# 2. Install (clean install, tanpa node_modules lama)
npm ci --no-audit --no-fund

# 3. Test suite (mocked — tidak butuh SOL, tidak butuh RPC)
npm test                      # HARUS: worker 6/6 + web 59/59 = 65/65, 0 fail

# 4. Production build (typecheck + 9 routes)
npm run web:build             # HARUS: "Generating static pages (6/6)", 0 error

# 5. Smoke server lokal (tanpa keypair, tanpa RPC khusus)
cd apps/web && npm run start -- -p 3100 &
curl -s -o /dev/null -w "home: %{http_code}\n" http://localhost:3100/
curl -s http://localhost:3100/api/markets | head -c 300; echo
curl -s -o /dev/null -w "proof-missing: %{http_code}\n" http://localhost:3100/api/proof/999999
# HARUS: home 200, /api/markets 200 (markets: [] bila belum ada market live),
# proof tak dikenal 404 dengan pesan jujur (bukan 500).
kill %1

# 6. Demo live (Vercel — jangan rusak)
curl -s -o /dev/null -w "vercel demo: %{http_code}\n" https://strikepulse.vercel.app
# HARUS: 200. (JANGAN pakai URL deployment-spesifik
# strikepulse-3fxm8k59n-hasan-asgap.vercel.app — URL itu di balik Vercel
# Authentication untuk pengunjung anonim dan mengembalikan 302.)
```

## Hasil yang dicatat (isi setelah menjalankan — JANGAN isi dari ingatan)

| Item | Hasil (4 Des 2026) |
|---|---|
| HEAD yang diuji | `1b4eb95` — "maximize: 65/65 tests + CI, proof page, resolve guard, JUP feed, honest README" (clone bersih dari GitHub; tree diekstrak via `git archive HEAD`) |
| `npm ci` | exit 0 — 1.281 paket (5 mnt). Catatan: `/tmp` penuh saat pertama coba (ENOSPC, tmpfs 512M 100%) — judge-run dipindah ke tree `git archive` di home fs; `/tmp` dibersihkan ke 33%. |
| `npm test` (worker) | 6/6 ✅ |
| `npm test` (web) | 59/59 ✅ |
| `npm run web:build` | ✅ 6/6 static pages, 9 routes, 0 type error |
| Smoke home `/` | 200 ✅ |
| Smoke `/api/markets` | 200 ✅ — `{"ok":true,"count":0,"markets":[]}` (jujur: 0 market, tanpa data palsu) |
| Smoke `/api/proof/999999` | 404 ✅ — `{"ok":false,"error":"proof not found (market may not be resolved yet)"}` |
| Smoke `/proof/999999` (halaman) | 200 ✅ — merender state "belum ada proof" |
| Demo Vercel | 200 ✅ — https://strikepulse.vercel.app (domain produksi, HTML app asli). URL deployment-spesifik mengembalikan 302 ke Vercel SSO untuk anonim — jangan dipakai sebagai link demo. |

## Yang TIDAK bisa diuji tanpa SOL (jujur dicatat, bukan disembunyikan)

- Market live pertama + swap YES/NO + resolve Pyth + `claimWinnings` +
  `proofs/<id>.json` (butuh `worker/e2e.cjs` + SOL ≥0,2 ke builder).
- Video pitch/teknis dari tx live (butuh M1 hijau).
- Angka traction (user/trade/volume/fee) — tetap 0 sampai M1 jalan.

Sesudah SOL mendarat, jalankan E2E, lalu ULANGI judge-run ini dan isi
bagian "bukti live" di `hidden_files/SUBMISSION-STORY-DRAFT.md` dengan
tx Solscan + proof — baru submit.
