# Salo

**“Who will cover?”** — a shift-coverage board for Philippine small businesses. Someone calls in
sick at 6am; the owner needs to know who can cover by 8, what it costs, and how to reach them
without typing seven texts by hand.

Built for carinderias, coffee shops, salons, small retail and clinics with **7–12 staff**, one owner
who also works the floor, daily-paid crew, and everything coordinated in a Viber or Messenger group.

![A staff member's signed link: the shift, the take-home pay, and two buttons](docs/screenshot.png)

*A staff link from the seeded demo board — no password, one tap, and the pay is computed before
they answer.*

---

## What it does

The owner posts a shift. Salo ranks the staff who could take it, explains *why* each one is ranked
where they are, mints one signed link per person plus one group link, and tracks the answers as they
come in — first yes wins, everyone else is told kindly. It also prices the shift under DOLE premium
rules and keeps a log of fill time, cost and fairness.

Salo answers exactly one question: *who can cover this shift, in what order should we ask, and what
will it cost me?* It is not payroll, payslips, SSS/PhilHealth/Phil-IBIG, POS, inventory, timekeeping,
chat, or weeks-in-advance scheduling.

| Screen | Route | What it does |
|---|---|---|
| Setup | `#/setup` | Business type + headcount drive the DOLE entitlement gate |
| Staff | `#/staff` | Name, mobile, daily rate, rest day, roles, unavailable weekdays |
| Post a shift | `#/new-shift` | Live cost preview, computed per hour |
| Who to ask | `#/shift/:id` | Ranked ≤5 candidates, reason chips, a share link per person |
| Staff view | `#/s/:token` | Signed link, no login, **I can do it** / **Not available** |
| Live coverage | `#/shift/:id` | Answers with elapsed time, confirm, retry, close |
| Group link | `#/g/:token` | Free path: drop one link in Viber/Messenger, staff tap their name |
| Log | `#/log` | Covered, unfilled, median fill time, shift cost, fairness, CSV |
| Settings | `#/settings` | Business, holiday premiums, holidays, disclaimer |

**Multiple businesses share one file, never one budget.** Each business owns its profile, staff,
holidays, shifts, offers and link secret. The top bar switches between them (or adds one), and
Settings lists the others and can delete the active one. Because every business signs its own links,
a staff or group link from one shop cannot open another's shift.

---

## Key decisions

**The exemption gate exists because most tools get it wrong.** For a 7-person carinderia the
correct answer to “what does holiday pay add?” is often *“nothing — it doesn’t apply to you.”*
Salo asks business type and headcount first and sets flags:

- `holiday_pay_applies = !(retail_or_service && headcount < 10)` — Labor Code Art. 94(a)
- `nsd_applies = !(retail_or_service && headcount <= 5)` — Omnibus Rules, Book III, Rule II
- `sild_applies = !(retail_or_service && headcount <= 10)` — Handbook, Book III

When a shop is exempt, the premium is still **shown**, labelled *“Not required for you (Art. 94) —
you may still pay it if you choose.”* Never silently applied, never hidden. Settings has an
explicit “pay exempt premiums anyway” switch; the default is off.

**Changing that switch only re-prices jobs nobody has answered.** The stored cost is the
record: a filled or confirmed job keeps the pay the answer was given at, and a closed log is
never re-priced. Only a draft or offered job still follows today's rules on the next start, so
flipping the switch never rewrites what someone already agreed to — the card shows today's price
beside it, and the CSV row keeps the recorded amount.

**Money is integer centavos everywhere.** No floats in storage, no `parseFloat` rounding drift. A
rate of ₱520.00 is `52000`, and rounding happens once, at the end.

**Costs are computed per hour segment.** A 2pm–10pm shift has zero NSD hours; a 10pm–2am shift has
four, and if it crosses a holiday or the staff member’s rest day the two halves are priced
differently. `computeShift` walks the shift one clock hour at a time, giving each hour its own day
multiplier, night differential and overtime premium.

**Overtime is counted from the start of the shift, not the calendar day.** A 10pm–8am shift is one
10-hour workday: hours 9–10 carry the OT premium even though they are on the next calendar date.

**Links only — Salo never texts anyone.** Every opening becomes a personal signed link plus one
group link; the owner drops them in the Viber or Messenger chat they already use, where the reply
also lands. That keeps the tool free to run, needs no gateway, sender approval or per-message
budget, and nothing leaves the machine. Each person's mobile number is still on their staff record,
so the owner can call someone who has not answered.

**The first accept wins, and the loser is told kindly.** The race is settled server-side: the moment
one yes fills the last slot the shift is `filled`, and a later yes gets *“Ana got there first —
thanks anyway!”* — never silence.

**Fairness is labelled as fairness, not law.** The ranking nudges away from someone already at 4+
shifts this week, someone whose rest day it is, and someone who would get less than 8 hours between
shifts. It is a nudge (score), not a hard block, and each reason is shown as a chip. Only real
unavailability (roles/patterns) filters a person out.

**One owner, not an account system.** The password is set on the first visit (or supplied with
`SALO_OWNER_PASSWORD`, which closes the first-claim window on a public deploy) and stored as a
scrypt hash with a random salt in `db.json`. The session is a stateless HttpOnly, SameSite=Strict
cookie signed with a key in the same file, so a restart does not sign the owner out, and changing
the password rotates that key so every signed-in device is out. A forgotten password is reset on
the machine itself with `npm run owner:reset` — no reset link or email to intercept, and whoever can
run that command already holds the data. Staff and group answer links stay password-free.

**The API is locked down by default.** It binds to `127.0.0.1` (`SALO_HOST=0.0.0.0` opts into
network access deliberately); only this server's own origin and `SALO_PUBLIC_URL` may write (403
otherwise); writes must be `application/json` (415 otherwise); bodies are capped at 256 KB;
sign-in allows 10 tries per address per 15 minutes; staff and group answers allow a burst of 30 per
address, then one every two seconds.

**One saved document, written atomically.** Locally there is no database: saving writes a temp
file, `fsync`s it, then `rename`s it over `db.json`, so a crash leaves either the old board or the
new one — never half of each. A deployment stores the same document in one Upstash-compatible Redis
key, with the previous two generations in two more keys, for the same reason: a function's bundle
has no durable disk. An unreadable board is restored from the newest good generation, with the broken
one set aside as `.corrupt` (or `salo:board.corrupt`) instead of silently reseeding demo data. That
is a deliberate trade: one shop, zero setup — at the cost of a single writer and whole-document
rewrites.

**A small hand-written server, no framework.** `server/app.ts` is a Node `http` handler with a
route list, a MIME table and an SPA fallback rather than Express or Next; the client is React with
Vite and a hand-rolled hash router. Routing, static files and status codes are visible in the code
instead of supplied by a framework.

**Installable from the browser, not an app.** Staff never install anything: they get a signed link
in the group chat. The owner can add the board to their home screen from the browser. No app-store
review, no download on a 3G phone.

---

## How to run it

```bash
npm install
npm run dev      # API on :8787, app on :5173
```

Open <http://localhost:5173>. The first launch seeds **Nena’s Carinderia** (Western Visayas, 7 staff,
4 past shifts) so the flow is usable immediately; “Reset demo data” in Settings restores it, and the
business profile is editable from Settings → Business or `#/setup`.

```bash
npm run typecheck   # tsc --noEmit, strict
npm run lint        # eslint, type-aware
npm test            # 126 tests: peso math, gate, HTTP guards, board storage, deploy guard, auth, reset
npm run build       # site bundle + the committed Vercel function; `npm start` serves dist/ + the API on :8787
```

CI runs typecheck, lint, the full suite and a production build on every push
(`.github/workflows/ci.yml`: Node 22, `ubuntu-latest`, `npm ci`). Requires Node 18.18+ (`engines` in
`package.json`; developed on Node 22). On Windows without Node on PATH, `start.cmd` uses the
portable runtime in `.tools/` if present.

| Variable | Default | What it does |
|---|---|---|
| `PORT` | `8787` | API port |
| `SALO_HOST` | `127.0.0.1` | Bind address; `0.0.0.0` exposes it to the network on purpose |
| `SALO_DATA_FILE` | `data/db.json` | Board file (use a throwaway path for demos and tests) |
| `SALO_OWNER_PASSWORD` | — | Sets the owner password on a fresh board instead of first-run setup |
| `SALO_PUBLIC_URL` | dev script sets `http://127.0.0.1:5173` | Origin used to build staff/group links and to allow writes; on Vercel it falls back to `VERCEL_PROJECT_PRODUCTION_URL`, so set it for a custom domain |
| `WEB_PORT` | `5173` | Vite dev server port used by `npm run dev` |
| `UPSTASH_REDIS_REST_URL` / `KV_REST_API_URL` | — | Board store: with the token, the board lives in one KV key instead of the file; required on Vercel, which refuses to serve the board without it |
| `UPSTASH_REDIS_REST_TOKEN` / `KV_REST_API_TOKEN` | — | Token for that KV store |

**Nothing is sent by the server: Salo only makes links.** No analytics, no third-party calls.

### Deploying on Vercel

`vercel.json` builds the Vite app and points every `/api/(.*)` request at one function. That
function is the committed `api/index.mjs`, a plain ESM bundle of `server/vercel.ts` that imports
nothing local: Vercel does not compile Salo's TypeScript for it, and this repo's `.ts`-extension
imports are never resolved by Vercel's builder. `npm run build` refreshes the bundle, and CI fails
if the committed copy drifts. A function has no durable disk, so a deployment needs a board store
outside it. Without one Salo refuses every request with a 500 naming the variables it needs,
rather than quietly keeping the board in a file that the next cold start replaces with demo data.

1. Add an Upstash Redis database (Vercel Marketplace → Upstash for Redis) and connect it to the
   project. It injects `KV_REST_API_URL`/`KV_REST_API_TOKEN`; Salo reads the Upstash names too.
2. Import the repo in Vercel — `vercel.json` already sets **Vite**, `npm run build`, `dist`.
3. Set `SALO_OWNER_PASSWORD` so the board is shut from the first request. Staff links and the
   allowed write origin come from Vercel's own production URL, so `SALO_PUBLIC_URL` is only needed
   for a custom domain (or when Salo is hosted somewhere else).
4. Open the production URL and sign in. The first request seeds the demo board into the KV key;
   “Reset demo data” restores it.

Use the production URL, not a preview deployment: previews get a different URL per commit and only
the configured origin may write. The KV key is one document with one writer, so two function
instances that save at the same moment are last-write-wins — exactly like two writes to the file.
`npm run owner:reset` works against the same KV store when the two variables are set locally.

---

## Honest limits

- **Not legal advice, and the law moves.** Proclamations and wage orders change yearly. The holiday
  seed is editable in Settings, the heading names the current year and says so when that year has no
  dates yet, and only the NCR minimum-wage band is filled in — other regions are blank on purpose
  rather than showing a stale number. The exemption logic is a starting point for a 7–12 person
  shop, not a legal opinion.
- **A cost estimate, not a payroll figure.** No payslips, contributions, loans, 13th month or
  timekeeping; the number on screen is what the owner should expect to pay for that shift.
- **One writer, one document.** The board is loaded into memory and rewritten whole on save. Two
  processes — or two Vercel function instances — that save at the same moment are last-write-wins,
  and the store has no locking. Right for one shop; a real database with row-level writes would be
  needed for multi-branch or concurrent editors.
- **One owner, no accounts.** There is no per-user login, no roles, no audit trail of who changed
  what. Staff never sign in; their access is the signed link they were sent.
- **Sign-out is not revocation.** Logging out clears the browser cookie. A copied cookie stays valid
  until it expires (30 days) or the password is changed, because there is no server-side session
  list to delete from.
- **Installable, not offline.** The manifest lets the owner add it to a home screen, but there is no
  service worker, so the board needs a connection.
- **No end-to-end or accessibility testing.** Verification is 126 unit and HTTP-level tests plus
  manual click-throughs, not a browser suite or a screen-reader pass.
- **Two dev-only dependency advisories.** `npm audit` reports one moderate and one high against
  Vite's bundled dev server; `npm audit --omit=dev` is clean, and the fix is the Vite 6 major
  upgrade.
- **Not deployed, no real users.** It has been run locally against the JSON file, and the deployment
  path only against a stand-in KV server, not operated in production, so there are no availability or
  load numbers to quote.
- **The HTTP server is hand-rolled.** No compression, HTTP/2 or TLS; put it behind a small reverse
  proxy if it ever leaves localhost. On Vercel the same handler runs as one function, so Vercel's own
  edge supplies TLS and compression for `/api`.

---

## Rules

DOLE *Handbook on Workers’ Statutory Monetary Benefits* (BWC) equivalent-pay table, encoded as data
in `src/lib/rules.ts` (`MULTIPLIERS`, `NSD_MULTIPLIER`, `OT_MULTIPLIER`), versioned as
`DOLE-BWC-2026.1`.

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
| Overtime on rest day / special / regular holiday | ×1.30 on that day’s rate |

The post-shift screen also shows a soft minimum-wage reference for Metro Manila (₱755 non-agri,
₱718 retail/service with ≤15 workers); it is a warning, never an input to the cost.

### Where the hour-by-hour engine differs from the handbook table

The handbook's eight worked examples are reproduced in `server/peso.test.ts`. Two notes:

1. **Rows 5–8 are whole-day abstractions.** The table states “rest day, night shift, 8h = ₱715”. A
   real 10pm–6am shift on the rest day's eve changes calendar date at midnight, so the engine prices
   the two hours before midnight as rest day and the six after as ordinary. That blend is ₱591.25,
   and the test asserts it explicitly. The table value ₱715 is asserted at the multiplier level
   (`1.3 × 1.1`), which is what the handbook row actually says.
2. **The OT-night row.** Read literally the table gives ₱756.25 for “ordinary day, night, 8h + 2h
   OT”, which only appears if NSD is applied twice on the OT hours (1.25 × 1.1 × 1.1 = 1.5125). The
   handbook's equivalent-pay rule and this engine both give 1.25 × 1.1 = 1.375, so the build
   computes **₱721.88** (550 + 171.875) and the test documents the difference. Compounding instead
   is a one-line change in `computeShift`.

---

## Sharing — links only

| Path | Status | Cost |
|---|---|---|
| Share link into the Viber/Messenger group (`#/g/:token`) | **Live, v1** | ₱0 |
| Personal signed staff link (`#/s/:token`) | **Live** | ₱0 |
| Viber Business Messages / Bot API | Not built — needs an aggregator and sender approval | — |
| SMS | **Removed** — no gateway, no per-message cost, no budget | — |

Sending a shift mints one personal link per ranked candidate plus the group link; the owner copies
them into the group chat, and answers arrive on the same signed links. Retry re-links only the
people who have not answered yet and restarts the 45-minute countdown the links show; Salo runs no
background scheduler, so the owner taps the retry.

---

## Data model

`data/db.json` (git-ignored) holds the owner credentials and session key at the root, then per
business: `business`, `secret`, `staff`, `shifts`, `offers`, `holidays`. Money in centavos.
`breakdown` stores the full per-segment cost on every shift, so the log can explain any number after
the fact, and `rulesVersion` is stored so a shift priced under an older rule set is identifiable.

Staff links are HMAC-SHA256 signed (`server/tokens.ts`) with the business's secret, expire in 14
days, and are scoped to one shift + one person (or one shift for the group link) — a token cannot be
edited into another person’s link.

**Data privacy (RA 10173):** names, numbers and pay are stored for one purpose — covering shifts.
Consent text appears on the staff view, the owner can delete a staff member, and resetting demo data
wipes everything. No analytics and no third-party calls at all.

---

## What I’d change at 500 shops

- **Delivery.** Links are only as fast as the owner's thumb. A Viber Business Message sender would
  let the board push the same signed link into the group automatically, with delivery receipts the
  log could show.
- **Holiday calendars.** Proclamations change annually and locally. Move `holidays` to a versioned,
  reviewable dataset with per-region and per-city layers, and show the effective proclamation.
- **Rules versions.** A shift priced in 2026 must stay explainable in 2029: store the rule profile
  snapshot on the shift, not just a version string.
- **Multi-slot and multi-branch.** `slots` already exists; per-branch rest-day patterns and shared
  staff across branches is where the data model would need real work.

---

## License

MIT — see [LICENSE](LICENSE).
