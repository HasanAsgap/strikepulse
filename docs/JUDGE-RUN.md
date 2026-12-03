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
curl -s -o /dev/null -w "vercel demo: %{http_code}\n" https://strikepulse-3fxm8k59n-hasan-asgap.vercel.app
# HARUS: 200.
```

## Hasil yang dicatat (isi setelah menjalankan — JANGAN isi dari ingatan)

| Item | Hasil (4 Des 2026) |
|---|---|
| HEAD yang diuji | `[ISI — git log -1 dari clone bersih]` |
| `npm ci` | `[ISI — exit code]` |
| `npm test` (worker) | 6/6 ✅ (4 Des 2026, dijalankan lokal — ulangi dari clone bersih) |
| `npm test` (web) | 59/59 ✅ (4 Des 2026, dijalankan lokal — ulangi dari clone bersih) |
| `npm run web:build` | ✅ 6/6 static pages, 9 routes, 0 type error (4 Des 2026) |
| Smoke home `/` | `[ISI]` |
| Smoke `/api/markets` | `[ISI]` |
| Smoke `/api/proof/999999` | `[ISI — harap 404 jujur]` |
| Demo Vercel | `[ISI — harap 200]` |

## Yang TIDAK bisa diuji tanpa SOL (jujur dicatat, bukan disembunyikan)

- Market live pertama + swap YES/NO + resolve Pyth + `claimWinnings` +
  `proofs/<id>.json` (butuh `worker/e2e.cjs` + SOL ≥0,2 ke builder).
- Video pitch/teknis dari tx live (butuh M1 hijau).
- Angka traction (user/trade/volume/fee) — tetap 0 sampai M1 jalan.

Sesudah SOL mendarat, jalankan E2E, lalu ULANGI judge-run ini dan isi
bagian "bukti live" di `hidden_files/SUBMISSION-STORY-DRAFT.md` dengan
tx Solscan + proof — baru submit.
