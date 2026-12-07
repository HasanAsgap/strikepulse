# SUBMISSION STORY — StrikePulse (STALE — DO NOT USE FOR SUBMISSION)

> ⚠️ **DO NOT USE THIS FILE FOR THE DEVPOST FORM OR ANY SUBMISSION TEXT.**
> This draft is stale and dangerous: it was written 4–5 Dec 2026, before the
> PDA program, the VAA proofs, Blink, liquidations, and venues landed. Every
> load-bearing claim in it is now wrong. It is kept only as a labelled stub
> so nobody copies its text into the form by mistake.
>
> **Sole source of truth for submission text: `README.md`** (re-pinned with
> fresh live numbers by the coordinator before submit) **+ the live demo**
> https://strikepulse.vercel.app (`/api/markets`, `/api/proof/<id>`).
> If a new story draft is ever needed, write it fresh from the README and
> the live API — never by reviving the claims below.

## What is wrong with the old draft (why it must not be used)

- **"TIDAK ADA VAA di proof mana pun" — FALSE since ronde 4 (7 Dec).**
  Proofs written since ronde 4 record the base64 VAA from Hermes
  (`binary.data[0]`); PDA markets #133979170113749 and #61008603765455 have
  FULL MATCH VAA proofs verified three ways.
- **"Resolver kami adalah keeper wallet (bukan PDA)" / "PDA authority adalah
  upgrade yang didokumentasikan, bukan klaim yang sudah ada" — FALSE.**
  The `strikepulse_pda` program (`AnZbjPsfLPwvpecNyPq38PanDQ2VUBxpdxA4XPMZG4Wh`,
  devnet) is live since 7 Dec; 36 of 39 live markets are PDA-authority
  (verified live 8 Dec 2026 ~06:10 WIB) and 3 PDA markets resolved via
  `resolve_via_pda`.
- **Numbers frozen at 5 Dec** — "86 market on-chain, 7 resolved",
  "0 user / 0 trade organik — E2E satu-satunya trade", "target submit
  7 Des 2026". Live at 8 Dec ~06:10 WIB: 267 markets, 222 resolved
  (92 YES / 130 NO), 39 live; deadline is 9 Dec 2026 04:00 WIB.
- **"JUP dikonfigurasi, aktif setelah run E2E pertama"** — no JUP market
  exists; the JUP feed is configured only.
- **Rival claims unverified and unusable** — the draft scores PredictPulse
  "9/10" and Strike–VladimirRadev "8/10" and claims grid widths for them.
  The top-30 audit (8 Dec 2026) could not find the PredictPulse or
  Strike–VladimirRadev repos at all — do not write any numbers for them
  in the form.
- **Video placeholders** — "belum direkam, URL diisi sebelum submit 7 Des".
  v3-final is public (https://youtu.be/9L8jNTSxW8k); v4 was recorded
  7 Dec ~04:15 WIB and is not yet uploaded (see README).

## History

The full original draft is preserved in git history — last version commit
`5f01afa` ("docs: story draft — /proof live, traction 86 market / 7
resolved, cadence jujur", 5 Dec 2026). Its 5 Dec E2E section was accurate
for its day (market #22914418781794, 5 devnet tx, all FINALIZED); everything
after that date superseded it. Replaced by this stub in ronde 9
(8 Dec 2026) so the stale claims cannot be pasted into the submission form.
