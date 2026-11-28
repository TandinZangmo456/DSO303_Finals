# BorrowBox

Peer-to-peer item lending for one college. Verified students list things they own (tents, calculators, books…), other students request to borrow them for specific dates, and both sides confirm the handover and return. Ratings build a trust profile. Admins moderate users and listings, manage categories and pickup spots, and resolve disputes. Notifications go out through a Telegram bot.

This repository contains **application code only**. It deliberately has no cloud infrastructure, IaC, CI/CD or deployment manifests.

---

## Contents

- [Architecture](#architecture)
- [Repository layout](#repository-layout)
- [Prerequisites](#prerequisites)
- [Local setup (first time)](#local-setup-first-time)
- [Running everything](#running-everything)
- [Telegram bot setup](#telegram-bot-setup)
- [Tests](#tests)
- [Configuration reference](#configuration-reference)
- [Production notes](#production-notes)
- [Key design decisions](#key-design-decisions)
- [Troubleshooting](#troubleshooting)

---

## Architecture

```
 ┌──────────────┐  HTTPS/JSON   ┌────────────────────────────────────────┐
 │  Web (React) │ ────────────▶ │ API: modular monolith (Express)        │
 └──────────────┘               │  auth · users · items · search ·       │
                                │  loans · reviews · admin               │
                                │                                        │
                                │  EventPublisher ──▶ outbox_events      │──┐ same DB transaction
                                └───────────────┬────────────────────────┘  │ as the state change
                                                │ Prisma                    │
                                       ┌────────▼─────────┐                 │
                                       │ Postgres:        │◀────────────────┘
                                       │   borrowbox      │
                                       └────────▲─────────┘
         ┌──────────────────────┐               │ polls outbox (FOR UPDATE SKIP LOCKED)
         │ Scheduler (command)  │───────────────┤
         │ overdue, reminders,  │               │
         │ expiry, auto-complete│      ┌────────┴──────────────────┐     ┌──────────┐
         └──────────────────────┘      │ Notifier service          │────▶│ Telegram │
                                       │ idempotent handlers,      │◀────│ Bot API  │
                                       │ retries + backoff, DLQ    │     └──────────┘
                                       └────────┬──────────────────┘
                                       ┌────────▼─────────┐
                                       │ Postgres:        │  (its own data store)
                                       │ borrowbox_notify │
                                       └──────────────────┘
```

| Process | What it does | Scales |
|---|---|---|
| **API** (`apps/api`) | All business rules. Stateless: sessions are JWTs plus DB-backed refresh tokens, and rate limits are counted in Postgres. | Horizontally |
| **Notifier** (`apps/notifier`) | Consumes domain events, renders messages, sends them via Telegram, and runs the bot that links accounts. | Horizontally. Outbox rows are claimed with `SKIP LOCKED`; the Telegram poller elects a leader via an advisory lock. |
| **Scheduler** (`apps/api/src/scheduler.ts`) | Time-based jobs: mark loans overdue, send due-soon reminders, repeat overdue alerts, expire stale requests, auto-complete returned loans, clean up expired tokens. | Run one at a time, e.g. from cron. Each job is idempotent, so an accidental overlap is harmless. |
| **Web** (`apps/web`) | React SPA. Static files after `vite build`. | Any static host or CDN |

A correlation ID (`x-request-id`) is created or accepted per HTTP request. It is written into every log line and stored on each outbox event, and the notifier logs with it. One user action can therefore be traced across processes. Scheduler runs use `scheduler-<uuid>`.

More detail: [docs/data-model.md](docs/data-model.md) (ER diagram, table ownership, loan state machine).

---

## Repository layout

```
apps/
  api/            Express + Prisma API, scheduler, tests (Vitest + Supertest)
    prisma/       schema, migrations (incl. hand-written constraints), seed
    src/core/     config, logging, errors, storage, email, event publishing
    src/modules/  auth, users, items, search, loans, reviews, admin
  notifier/       Notification service (own Prisma schema + DB)
  web/            React + TypeScript + Vite frontend
packages/
  shared/         Event contract types shared by API and notifier (types only)
docker/           Postgres init script (creates the notifier DB)
docs/             Data model and state machine
docker-compose.yml  Local Postgres + Mailpit only
```

---

## Prerequisites

- **Node.js ≥ 22.12** and npm 10+
- **Docker** with Compose, for local Postgres and Mailpit

---

## Local setup (first time)

```bash
# 1. Install all workspaces
npm install

# 2. Start Postgres (localhost:5432) and Mailpit (SMTP localhost:1025, inbox http://localhost:8025)
npm run db:up

# 3. Create env files from the documented examples
cp apps/api/.env.example      apps/api/.env
cp apps/notifier/.env.example apps/notifier/.env
cp apps/web/.env.example      apps/web/.env
```

Then **edit the secrets** in the two backend `.env` files. Generate each value with:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

| Variable | Where | Rule |
|---|---|---|
| `JWT_ACCESS_SECRET` | api | its own random value |
| `TELEGRAM_LINK_SECRET` | api **and** notifier | **same** value in both |
| `INTERNAL_API_TOKEN` | api **and** notifier | **same** value in both |

Set `ALLOWED_EMAIL_DOMAIN` in `apps/api/.env` to your college's domain, for example `rub.edu.bt`. Only addresses at that domain can sign up.

To get a first admin, uncomment and fill `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` (min 12 chars) / `SEED_ADMIN_NAME` in `apps/api/.env`.

```bash
# 4. Generate Prisma clients and apply migrations (both databases)
npm run db:generate
npm run db:deploy

# 5. Seed categories, pickup locations and the admin account
npm run db:seed
```

> During schema development use `npm run db:migrate` (`prisma migrate dev`) instead of `db:deploy`.

---

## Running everything

Use four terminals. Only the API and web are strictly needed to click around.

```bash
npm run dev:api        # API        → http://localhost:4000   (health: /health/live, /health/ready)
npm run dev:notifier   # notifier   → http://localhost:4100
npm run dev:web        # frontend   → http://localhost:5173
npm run scheduler      # run all scheduled jobs once and exit
```

For the scheduler, either:

- run it repeatedly in development: `npm run scheduler:loop -w @borrowbox/api` (every `SCHEDULER_INTERVAL_SECONDS`), or
- in production, invoke the built command `node dist/scheduler.js` from any cron-like trigger (`npm run start:scheduler -w @borrowbox/api`).

The Vite dev server proxies `/api` and `/files` to the API. The browser therefore talks to a single origin, and the `SameSite=Strict` refresh cookie just works.

**Try it:**

1. Open http://localhost:5173 and sign up with an address at your `ALLOWED_EMAIL_DOMAIN`.
2. Open Mailpit at http://localhost:8025 and click the verification link.
3. Log in, list an item and add photos.
4. Sign up a second user, then request to borrow the item for some dates.
5. As the first user, approve the request on Loans → Lending.
6. Both users confirm the handover, then the return. The lender completes the loan, and both leave reviews.
7. Log in as the seeded admin and open **Admin** to see reports, users, listings, the catalog, disputes and the audit log.

Without a Telegram bot token the notifier still processes every event. It records the notification as `SKIPPED`, and with `NOTIFY_LOG_MESSAGES=true` it prints the message text to its log, so you can see what would have been sent.

### Production builds

```bash
npm run build                          # typechecks + builds api, notifier and web
npm run start -w @borrowbox/api        # node dist/main.js
npm run start -w @borrowbox/notifier
# apps/web/dist/ is a static site. Build it with VITE_API_URL set if the API is on another origin.
```

---

## Telegram bot setup

1. In Telegram, open **@BotFather** and send `/newbot`. Pick a display name and a username ending in `bot`, e.g. `MyCollegeBorrowBoxBot`.
2. BotFather replies with a **token** like `123456789:AA…`. Treat it as a password.
3. Put the token in **`apps/notifier/.env`** only:
   ```env
   TELEGRAM_BOT_TOKEN=123456789:AA...
   TELEGRAM_MODE=polling
   ```
4. Put the bot's username, without `@`, in **`apps/api/.env`**:
   ```env
   TELEGRAM_BOT_USERNAME=MyCollegeBorrowBoxBot
   ```
5. Restart the API and the notifier.
6. In the web app go to **Profile → Telegram notifications → Link Telegram**. Telegram opens the bot with a one-time code. Press **Start**, and the profile card switches to "Linked".

How linking works: the API signs a short-lived code (HMAC with `TELEGRAM_LINK_SECRET`) containing your user ID. The bot verifies the signature and stores *user → chat* in the notifier's database, and each code works once. The API never sees your chat ID and never talks to Telegram.

**Webhook mode (production):** set `TELEGRAM_MODE=webhook`, `TELEGRAM_WEBHOOK_URL=https://<notifier-host>/telegram/webhook` and a random `TELEGRAM_WEBHOOK_SECRET`. The notifier registers the webhook on startup and checks Telegram's secret header on every update. Polling needs no public URL, so it is the right choice locally.

If a user blocks the bot, sends get a 403. The notifier then marks the notification skipped and removes the link rather than retrying forever.

---

## Tests

```bash
npm run db:up      # tests need Postgres running
npm test           # API tests, then notifier tests
```

- Tests use **separate databases**: `borrowbox_test` and `borrowbox_notify_test`. They are migrated automatically before each run. As a safety guard, the setup refuses any database whose name doesn't end in `_test`.
- **API** (Vitest + Supertest, real Postgres) covers:
  - auth, profile, items and photos, search filters and availability, Telegram linking, admin, reviews and trust stats
  - every **loan state transition** (allowed and forbidden, per role)
  - the scheduler jobs
  - **double-booking**: concurrent approvals of overlapping requests, plus direct SQL proving the exclusion constraint rejects overlaps even when application code is bypassed
- **Notifier**:
  - template rendering and HTML escaping
  - idempotent event handling (the same event twice produces one message)
  - retry and backoff, 429 `retry_after`, 403 handling
  - dead-lettering
  - concurrent outbox claiming
  - the link-code verification in the bot

Run a single workspace with `npm test -w @borrowbox/api`, or watch mode with `npm run test:watch -w @borrowbox/api`.

---

## Configuration reference

All configuration comes from environment variables and is validated at startup with Zod; a bad or missing value stops the process with a clear message. Every variable is documented inline in:

- [`apps/api/.env.example`](apps/api/.env.example): database, CORS/web URL, allowed email domain, JWT and cookie settings, SMTP, timezone, photo storage (local or S3), loan and scheduler tuning, Telegram linking, rate limits, admin seed
- [`apps/notifier/.env.example`](apps/notifier/.env.example): its own database, the event-bus database, bot token and mode, shared secrets, retry and batch tuning
- [`apps/web/.env.example`](apps/web/.env.example): `VITE_API_URL`, the dev proxy target, the photo-limit display hint. Everything here is **public**, because Vite inlines it into the bundle.

Secrets never appear in code or in committed files. `.env` files are git-ignored.

---

## Production notes

These are things the code expects from whatever platform runs it (this repo doesn't define the platform):

- `NODE_ENV=production`. This enables secure cookies by default and refuses unsafe drivers: `STORAGE_DRIVER=local` and `EMAIL_DRIVER=console` are rejected.
- **Photos:** `STORAGE_DRIVER=s3` with `S3_BUCKET` and `S3_PUBLIC_BASE_URL`. Credentials can be omitted to use the platform's default credential chain. Any S3-compatible store works (set `S3_ENDPOINT` / `S3_FORCE_PATH_STYLE` for MinIO or R2).
- **Migrations:** run `npm run db:deploy` once per release, before starting new API instances.
- **Health checks:** `/health/live` (process up) and `/health/ready` (database reachable) on both the API and the notifier.
- **Behind a load balancer:** set `TRUST_PROXY=1` (or the number of hops) so client IPs and rate limits are correct.
- **Logs** are JSON on stdout (`LOG_PRETTY=false`). Tokens, passwords and cookies are redacted.
- **CORS:** only `WEB_APP_URL` (or `CORS_ORIGINS`) is allowed. If the web app and API are on different subdomains, set `COOKIE_DOMAIN` and consider `COOKIE_SAMESITE=lax`.
- **Scheduler:** run `node apps/api/dist/scheduler.js` every few minutes from a single scheduled trigger.

---

## Key design decisions

| Concern | Approach |
|---|---|
| No double booking | A Postgres **exclusion constraint** (`btree_gist`) on `(item_id, daterange)` for date-holding statuses (approved, handed over, overdue, disputed). Concurrent approvals can't both commit, whatever the application does. Approval also takes a per-item advisory lock, so overlapping requests are auto-declined deterministically. |
| State machine | One transition table in `loans/loan-states.ts`. The server computes `allowedActions` for each viewer, and the UI renders only those buttons. Every change goes through `LoanWriter.apply`, which checks an optimistic-lock `version`, writes a history row and enqueues events in the same transaction. |
| Handover/return | Both parties must confirm. A dispute snapshots the prior status, so "dismissed" can restore it. |
| Reliable notifications | **Transactional outbox**: events are committed with the state change and consumed by the notifier. Handlers are idempotent (`processed_events` plus unique dedupe keys). Sends retry with exponential backoff and jitter, then go to a `dead_letters` table. |
| Module boundaries | Modules talk through service interfaces wired in `container.ts`. The one documented exception is search, a read model that queries items directly for speed and then hydrates through `ItemsService`. |
| Sessions | Short-lived access JWT kept **in memory** in the browser. Rotating refresh tokens live in an `httpOnly`, `SameSite=Strict` cookie scoped to `/api/auth`, with reuse detection (a replayed token revokes the whole family). User status is checked on every request, so suspension takes effect immediately. |
| Uploads | Type and size limits in multer. Then **sharp** checks the real format, strips EXIF (including GPS) and re-encodes to WebP at most 1600px. Storage sits behind a `FileStorage` interface (local or S3). |
| Security baseline | Helmet; strict CORS; Postgres-backed rate limits (tighter on auth); Zod on every input; Prisma-only queries (no SQL built from strings); argon2id password hashing; RBAC with `requireRole`; ownership checks in services. Owners can't borrow their own items. |

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| `/health/ready` says the database is unreachable, or Prisma error `P1001` | Containers stopped: `npm run db:up`. |
| Signup says the domain is not allowed | Use an address at `ALLOWED_EMAIL_DOMAIN` (in `apps/api/.env`). |
| No verification email | Check Mailpit at http://localhost:8025 and that `EMAIL_DRIVER=smtp`. |
| Profile shows "Telegram notifications aren't set up" | Set `TELEGRAM_BOT_USERNAME` in the API env and restart. |
| Profile shows "notification service is unreachable" | Start the notifier and check that `NOTIFIER_INTERNAL_URL` / `INTERNAL_API_TOKEN` match. |
| Logged out after every page reload | Open the app through the Vite dev server (port 5173), not the API port, so the cookie and the requests share an origin. |
| `npm audit` reports high issues in `prisma` dependencies | They are in the Prisma CLI's dev tooling (not shipped in the runtime client). Re-check after upgrading Prisma. |
