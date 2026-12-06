# Salo

**“Who will cover?”** — a shift-coverage board for Philippine small businesses. Someone calls in
sick at 6am; the owner needs to know who can cover by 8, what it costs, and how to reach them
without typing seven texts.

For carinderias, coffee shops, salons, small retail and clinics with **7–12 staff**, one owner who
also works the floor, daily-paid crew, and everything coordinated in a Viber or Messenger group.

![A staff member's answer page: the shift, the take-home pay, and two buttons](docs/screenshot.png)

*An answer page from the seeded demo board — no password, one tap, and the pay is computed before
they answer.*

## What it does

- Ranks the staff who could take a shift and shows **why** each one is ranked where they are.
- Makes **one group link** per opening; the owner drops it in the team chat and staff tap their name.
- Tracks answers live — first yes wins, everyone else is told kindly.
- Prices the shift under DOLE premium rules and logs fill time, cost and fairness.

It answers one question: *who can cover this shift, in what order should we ask, and what will it
cost me?* Not payroll, payslips, SSS/PhilHealth/Phil-IBIG, POS, inventory, timekeeping or chat.

## Screens

| Screen | Route | What it does |
|---|---|---|
| Setup | `#/setup` | Business type + headcount drive the DOLE entitlement gate |
| Staff | `#/staff` | Name, mobile, daily rate, rest day, roles, unavailable weekdays |
| Post a shift | `#/new-shift` | Live cost preview, computed per hour |
| Who to ask | `#/shift/:id` | Ranked ≤5 candidates, reason chips, the group link to copy |
| Live coverage | `#/shift/:id` | Answers with elapsed time, confirm, reopen, close |
| Group link | `#/g/:token` | Drop one link in Viber/Messenger, staff tap their name |
| Staff answer | `#/s/:token` | Older personal links still open; nothing hands out new ones |
| Log | `#/log` | Covered, unfilled, median fill time, shift cost, fairness, CSV |
| Settings | `#/settings` | Business, holiday premiums, holidays, disclaimer |

Multiple businesses share one file, never one budget: each owns its profile, staff, shifts, offers
and link secret, so one shop's link cannot open another's shift.

## Key decisions

- **The exemption gate.** A 7-person carinderia is usually *not* required to pay a holiday premium.
  `holiday_pay_applies = !(retail_or_service && headcount < 10)` (Labor Code Art. 94(a)); NSD
  applies above 5 workers and SILD above 10. An exempt premium is still **shown**, never hidden,
  and Settings has a “pay it anyway” switch that is off by default.
- **Flipping that switch only re-prices unanswered shifts.** Filled, confirmed and closed rows keep
  the pay they were answered at; the card shows today's price beside the recorded one.
- **Money is integer centavos.** No floats in storage; ₱520.00 is `52000`, rounded once at the end.
- **Costs walk the clock hour by hour.** Each hour carries its own day multiplier, night
  differential and overtime premium, so a 10pm–2am shift that spans a holiday or rest day is priced
  in two halves. Overtime counts from the shift's start, not the calendar day.
- **One group link, nothing sent.** The owner copies it into the chat they already use; Salo sends
  no message and mints no per-person link, so there is no gateway, sender approval or per-message
  cost, and nothing leaves the machine. Mobile numbers stay on file so the owner can call.
- **First accept wins.** Settled server-side: the yes that fills the last slot makes the shift
  `filled`, and a later yes gets *“Ana got there first — thanks anyway!”*, never silence.
- **Fairness is a nudge, not a rule.** The ranking gently avoids someone at 4+ shifts this week,
  on their rest day, or under 8h since their last shift; each reason is a chip. Only real
  unavailability filters someone out.
- **One owner, no accounts.** The password is set on first visit (or with `SALO_OWNER_PASSWORD`) and
  stored as a scrypt hash in `db.json`; the session is a stateless HttpOnly, SameSite=Strict cookie
  signed with a key in the same file. Changing the password rotates that key. `npm run owner:reset`
  resets it on the machine itself — no reset email to intercept.
- **Locked down by default.** Binds `127.0.0.1` unless `SALO_HOST=0.0.0.0`; writes only from its
  own origin or `SALO_PUBLIC_URL` (403), JSON only (415), 256 KB body cap; sign-in allows 10 tries
  per address per 15 minutes, answer links a burst of 30 then one every two seconds.
- **One document, written atomically.** Locally a temp file is fsynced and renamed over `db.json`;
  on Vercel the same document lives in one Upstash key with two older generations. An unreadable
  board is restored from the newest good copy, with the bad one set aside as `.corrupt` — never
  silently reseeded. The trade: zero setup, one writer, whole-document rewrites.
- **Hand-written server, no framework.** `server/app.ts` is a Node `http` handler with a route list,
  a MIME table and an SPA fallback; the client is React + Vite with a hash router.
- **Installable from the browser.** Staff install nothing; the owner can add the board to a home
  screen. No app-store review, no download on a 3G phone.

## Run it

```bash
npm install
npm run dev      # API on :8787, app on :5173
```

Open <http://localhost:5173>. First launch seeds **Nena's Carinderia** (Western Visayas, 7 staff,
4 past shifts); edit it from Settings → Business or `#/setup`.

```bash
npm run typecheck   # tsc --noEmit, strict
npm run lint        # eslint, type-aware
npm test            # 128 tests: peso math, gate, HTTP guards, storage, deploy guard, auth, reset
npm run build       # site bundle + committed Vercel function; `npm start` serves dist/ + API on :8787
```

CI runs typecheck, lint, the suite and a production build on every push (`.github/workflows/ci.yml`,
Node 22, `ubuntu-latest`, `npm ci`). Needs Node 18.18+; developed on Node 22. On Windows without
Node on PATH, `start.cmd` uses the portable runtime in `.tools/`.

## Config

| Variable | Default | What it does |
|---|---|---|
| `PORT` | `8787` | API port |
| `SALO_HOST` | `127.0.0.1` | Bind address; `0.0.0.0` exposes it on purpose |
| `SALO_DATA_FILE` | `data/db.json` | Board file (throwaway path for demos and tests) |
| `SALO_OWNER_PASSWORD` | — | Owner password on a fresh board, instead of first-run setup |
| `SALO_PUBLIC_URL` | `http://127.0.0.1:5173` from `npm run dev` | Origin used for links and to allow writes; on Vercel falls back to `VERCEL_PROJECT_PRODUCTION_URL` |
| `WEB_PORT` | `5173` | Port used to build local links when `dist/` is absent; Vite itself is fixed on 5173 |
| `UPSTASH_REDIS_REST_URL` / `KV_REST_API_URL` | — | Board store: one KV key instead of the file; required on Vercel |
| `UPSTASH_REDIS_REST_TOKEN` / `KV_REST_API_TOKEN` | — | Token for that KV store |

No analytics, and no outside call but your own board store on Vercel (Upstash); locally nothing
leaves the machine.

## Deploy on Vercel

`vercel.json` builds the Vite app and sends `/api/(.*)` to one function, the committed
`api/index.mjs` — a plain ESM bundle of `server/vercel.ts` that imports nothing local. `npm run
build` refreshes it, and CI fails if the committed copy drifts.

1. Add Upstash Redis (Vercel Marketplace → Upstash for Redis) and connect it; it injects
   `KV_REST_API_URL` / `KV_REST_API_TOKEN` (Salo reads the Upstash names too).
2. Import the repo — `vercel.json` already sets Vite, `npm run build`, `dist`.
3. Set `SALO_OWNER_PASSWORD` so the board is shut from the first request. Links and the allowed
   write origin come from Vercel's own production URL; set `SALO_PUBLIC_URL` only for a custom domain.
4. Open the production URL and sign in; the first request seeds the demo board.

Use the production URL, not a preview (each preview has its own URL, and only the configured origin
may write). One KV document, one writer: two instances saving at once are last-write-wins.
`npm run owner:reset` works against the same store when those two variables are set locally.

## Sharing

| Path | Status | Cost |
|---|---|---|
| Group link, `#/g/:token` | **Live** | ₱0 |
| Personal signed link, `#/s/:token` | Older links still open; nothing hands out new ones | ₱0 |
| Viber Business Messages / Bot API | Not built — needs an aggregator and sender approval | — |
| SMS | **Removed** — no gateway, no per-message cost, no budget | — |

Press **Open for the group** on a shift, copy the group link, paste it into the chat. Staff tap
their name and answer; the first yes fills the shift. **Open again** on an expired shift restarts
the 45-minute countdown — Salo runs no background scheduler, so the owner taps it. Nothing is sent,
so there is no token to set, no Page to approve and no 24-hour messaging window.

## Data model

`data/db.json` (git-ignored) holds the owner credentials and session key, then per business:
`business`, `secret`, `staff`, `shifts`, `offers`, `holidays`; money in centavos. Each shift keeps
its full `breakdown` and the `rulesVersion` it was priced under, so any number stays explainable.

Links are HMAC-SHA256 signed (`server/tokens.ts`) with the business's secret, expire in 14 days, and
are scoped to one shift (plus one person, for an older personal link) — a token cannot be edited
into another person's link.

**Data privacy (RA 10173):** names, numbers and pay are stored for one purpose — covering shifts.
Consent text appears on the answer page and the owner can delete a staff member. No analytics, and
no outside call but the board store.

## Pay rules

DOLE *Handbook on Workers' Statutory Monetary Benefits* (BWC) equivalent-pay table, encoded in
`src/lib/rules.ts` (`MULTIPLIERS`, `NSD_MULTIPLIER`, `OT_MULTIPLIER`), versioned `DOLE-BWC-2026.1`.

| Work performed on | Multiplier |
|---|---|
| Ordinary day | 1.00 |
| Rest day | 1.30 |
| Special (non-working) day | 1.30 |
| Special non-working day on rest day | 1.50 |
| Double special non-working day | 1.50 |
| Regular holiday | 2.00 |
| Regular holiday on rest day | 2.60 |
| Double holiday | 3.00 |
| Night shift (10pm–6am), each hour | ×1.10 |
| Overtime, ordinary day | ×1.25 |
| Overtime on rest day / special / regular holiday | ×1.30 on that day's rate |

The post-shift screen shows a soft Metro Manila minimum-wage reference (₱755 non-agri, ₱718
retail/service with ≤15 workers) as a warning, never as an input to the cost.

The handbook's eight worked examples are in `server/peso.test.ts`. Two rows are whole-day
abstractions: a real 10pm–6am shift on the rest day's eve splits at midnight (₱591.25, not the
table's ₱715, which holds at the `1.3 × 1.1` multiplier level), and the literal OT-night row
(₱756.25) applies NSD twice — the engine gives ₱721.88, matching the handbook's equivalent-pay
rule.

## Honest limits

- **Not legal advice, and the law moves.** Proclamations and wage orders change yearly; only the NCR
  band is filled in, other regions are blank on purpose. The exemption logic is a starting point,
  not an opinion.
- **A cost estimate, not payroll.** No payslips, contributions, loans, 13th month or timekeeping.
- **One writer, one document.** The board is rewritten whole on save; two processes saving at once
  are last-write-wins, with no locking. Right for one shop.
- **One owner, no accounts.** No per-user login, roles or audit trail. Staff never sign in; their
  access is the group link the owner shares.
- **Sign-out is not revocation.** Logging out clears the cookie; a copied cookie lives until it
  expires (30 days) or the password changes, as there is no server-side session list.
- **Installable, not offline.** There is no service worker, so the board needs a connection.
- **No end-to-end or accessibility testing.** Verification is 128 unit and HTTP-level tests plus
  manual click-throughs, not a browser suite or a screen-reader pass.
- **Four dev-only advisories.** `npm audit` flags build and lint tooling only — cross-spawn,
  Vite's bundled esbuild (the one that needs the Vite 6 major upgrade) and minimatch, one each of
  low, moderate, high and critical; `npm audit --omit=dev` is clean.
- **Not deployed, no real users.** Run locally against the JSON file, and the deployment path only
  against a stand-in KV server — no availability or load numbers.
- **Hand-rolled HTTP server.** No compression, HTTP/2 or TLS; put it behind a reverse proxy if it
  leaves localhost. On Vercel the same handler runs as one function behind Vercel's edge.

## Where it would go at 500 shops

- **Delivery.** A Viber Business Message sender could push the same group link automatically, with
  delivery receipts the log could show.
- **Holidays and rules.** Versioned, per-region holiday datasets, and the rule profile snapshot on
  the shift, so a 2026 price stays explainable in 2029.
- **Multi-slot and multi-branch.** `slots` exists; per-branch rest-day patterns and shared staff do
  not, and that is where the data model needs real work.

## License

MIT — see [LICENSE](LICENSE).
