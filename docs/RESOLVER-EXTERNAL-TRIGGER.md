# Resolver external trigger — settle 15-minute markets in ≤ 5 minutes (P0 #7, ronde 11)

## The problem (verified 8 Dec 2026)

`strikepulse-resolver` already declares `schedule: "*/5 * * * *"` **and**
`workflow_dispatch` in `.github/workflows/resolver.yml`. But GitHub Actions
does not run the schedule every 5 minutes: the last 12 runs show the
*schedule* events landing roughly **once an hour**, not every 5 minutes:

| run created (UTC) | event | result |
|---|---|---|
| 2026-12-08 00:14 | schedule | success |
| 2026-12-07 22:37 | schedule | success |
| 2026-12-07 21:35 | schedule | success |
| 2026-12-07 20:36 | schedule | success |
| 2026-12-07 19:09 | schedule | success |
| 2026-12-07 18:04 | schedule | success |
| 2026-12-07 17:04 | schedule | success |
| 2026-12-07 16:04 | schedule | success |

(The `workflow_dispatch` runs in between were manual triggers by workers.)
A 15-minute market therefore settles ~1 hour after expiry. GitHub's
scheduler deprioritises frequent crons on free-tier repos; the workflow
itself is fine and idempotent — it only needs an **external pinger** that
calls `workflow_dispatch` every 5 minutes.

## What the pinger calls (exact)

```http
POST https://api.github.com/repos/HasanAsgap/strikepulse/actions/workflows/resolver.yml/dispatches
Accept: application/vnd.github+json
Authorization: Bearer <GITHUB_PAT>
Content-Type: application/json

{"ref": "main"}
```

Expected response: `204 No Content`. A new run then appears in
Actions → `strikepulse-resolver` with event `workflow_dispatch`.
`workflow_dispatch` was verified working on 8 Dec 2026 (manual dispatch
via the API returned 204 and a run started).

## Setup A (recommended): cron-job.org — free, no code

1. Create a GitHub token (do this once, as the repo owner):
   - https://github.com/settings/tokens → **Generate new token (classic)**
   - Scopes: `repo` and `workflow`. (Fine-grained alternative:
     https://github.com/settings/personal-access-tokens/new → repository
     `HasanAsgap/strikepulse` → Repository permissions: **Actions: Read
     and write**.)
   - Copy the token once. **Never paste it in chat, a repo file, or the
     Devpost form.** It only lives inside the cron-job.org job config.
2. Sign up free at https://cron-job.org (email + password, no card).
3. **Create cronjob** with exactly:
   - Title: `strikepulse-resolver-5min`
   - URL: `https://api.github.com/repos/HasanAsgap/strikepulse/actions/workflows/resolver.yml/dispatches`
   - Execution schedule: every **5 minutes** (cron expression `*/5 * * * *`)
   - Request method: **POST**
   - Request body: `{"ref":"main"}`
   - Headers:
     - `Accept: application/vnd.github+json`
     - `Authorization: Bearer <paste the token from step 1>`
     - `Content-Type: application/json`
   - Timezone: UTC (any — the interval is what matters).
   - Enable the job, save.
4. Verify: within ~10 minutes, Actions →
   https://github.com/HasanAsgap/strikepulse/actions/workflows/resolver.yml
   shows new runs every ~5 minutes with event `workflow_dispatch`, and
   15-minute markets resolve ≤ 5 minutes after expiry.

Free-tier note: cron-job.org's free plan allows 5-minute (and faster)
intervals; confirm the exact free limits on its pricing page at signup —
if it ever asks for a card, STOP and use Setup B instead.

## Setup B (alternative): Cloudflare Worker — free, needs a Cloudflare account

1. Sign up free at https://dash.cloudflare.com (no card for the free tier).
2. Workers & Pages → Create Worker → deploy a worker with a cron trigger
   (`wrangler.toml`: `[triggers] crons = ["*/5 * * * *"]`) whose
   `scheduled()` handler POSTs the same URL + body as above, with the
   token stored as a Worker secret (`wrangler secret put GITHUB_PAT`).
3. Same verification as Setup A step 4.

## What is NOT needed

- No change to `resolver.yml` (schedule + `workflow_dispatch` already on).
- No Vercel cron (Hobby plan only runs daily) and no paid service.
- No token is stored anywhere in this repo.

## Status

- [x] `workflow_dispatch` present in `resolver.yml` and verified working.
- [ ] External 5-minute pinger created (needs a human: GitHub token +
      cron-job.org account — an agent has neither and must not invent one).
