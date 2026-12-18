# HomeIQ

A free, bilingual (Ukrainian / English) web app for tracking utility bills across several flats: meter readings, per-flat tariffs, amounts to pay, payment status, comments and month-over-month / year-over-year statistics. Built for phone and desktop, and for readers with poor eyesight.

**Status:** all seven phases of the plan in [`docs/plan.md`](docs/plan.md) are built. The app is deployed at `homeiq.yanasworks.com` behind Cloudflare Access and installs on a phone's home screen.

## Screenshots

| Overview (desktop) | Flat page (phone) | Backup at the largest text size (phone) |
|---|---|---|
| <img src="docs/screenshots/overview.png" alt="Overview: totals for the month, unpaid bills, each flat's total" width="420"> | <img src="docs/screenshots/flat-phone.png" alt="A flat on a phone: this month's total and the cold-water bill" width="200"> | <img src="docs/screenshots/backup-phone-a++.png" alt="Backup page on a phone at text size A++" width="200"> |

<img src="docs/screenshots/chart-year-over-year.png" alt="Chart: monthly totals this year (solid blue) against last year (dashed grey)" width="640">

Screenshots use the fictional sample data from `npm run seed:sample`.

## Architecture

```mermaid
flowchart LR
  phone["Phone or desktop browser<br/>(installed app: manifest + service worker)"]
  subgraph cf["Cloudflare (free plan)"]
    access["Cloudflare Access<br/>email one-time code"]
    subgraph worker["Worker: homeiq"]
      assets["Static assets<br/>React app, icons, sw.js"]
      api["Hono API /api/*<br/>verifies the Access JWT again"]
    end
    d1[("D1 (SQLite)<br/>+ Time Travel, 7 days")]
    ai["Workers AI<br/>vision model"]
  end
  gh["GitHub: PR → CI<br/>merge → Workers Builds"]
  phone -->|every request| access
  access --> assets
  access --> api
  api --> d1
  api -->|meter photo, never stored| ai
  gh -->|migrate + deploy| worker
```

The calculation engine (`src/shared/calc.ts`) runs in both the browser (live preview) and the Worker (saving), so the two can never disagree.

## Stack

| Layer | Choice |
|---|---|
| Hosting | One Cloudflare Worker serves both the React app (static assets) and the API |
| API | [Hono](https://hono.dev) (TypeScript) |
| Database | Cloudflare D1 (SQLite), migrations in `migrations/` |
| Frontend | Vite, React 19, React Router, TanStack Query, i18next |
| Auth | Cloudflare Access (email one-time code), JWT verified again in the Worker |
| Tests | Vitest inside the Workers runtime (`@cloudflare/vitest-plugin`) |
| Deploy | Cloudflare Workers Builds: every merge to `main` builds, migrates and deploys. GitHub Actions runs typecheck, tests and build on every PR. |

## Design decisions

- **One Worker, one origin.** Static files are free and unlimited on Workers; only `/api/*` runs Worker code (`run_worker_first`), which keeps us far below the 100,000 requests/day limit.
- **Defence in depth for login.** Cloudflare Access blocks everyone at the edge, and the Worker still verifies the `Cf-Access-Jwt-Assertion` token itself (RS256 signature against the team's certificates, issuer, audience tag, expiry) and checks the email against an allowlist kept in a Worker secret. A request that skipped Access gets `401`/`403`.
- **No personal data in the repo.** The two users' emails, the Access team domain and audience tag are Worker secrets. A user row is created on first verified login.
- **Several meters per service.** A flat's "Cold water" service can have a kitchen and a bathroom meter; they share the service's tariff, and their charges are summed into one bill entry.
- **Integer money** (kopecks), integer tariffs (1/10,000 UAH) and integer meter values (thousandths): no floating-point errors. Details in the plan, section 4.
- **A pure calculation engine** ([`src/shared/calc.ts`](src/shared/calc.ts)): no database or HTTP code, so every rule is unit-tested on its own, and the same code can run in the browser for the live preview and in the Worker when saving.
  - Each line (meter × zone) is rounded to kopecks *half away from zero*, then lines are added. The intermediate product uses `BigInt`, so it is exact for any realistic value.
  - The previous value of a meter is its latest reading *before* the entry, ordered by date and then entry id (two checks on the same day stay in the order they were made); with no earlier reading it is the meter's initial value. A replacement meter is a new meter with its own initial value.
  - The tariff is the one with the latest `effective_from` on or before the check date. New prices add rows; old ones are never overwritten.
  - Saved readings keep **snapshots** of the previous value and price, so changing a tariff later never silently changes a saved bill. When a past entry is edited or deleted, `recalcChain` recomputes the following entry of each affected meter and zone (with its own price snapshot) and blocks the change if it would make a later consumption negative.
  - Problems come back as codes (`no_tariff`, `negative_consumption`, `missing_reading`, …), all at once, and the UI translates them.
- **Parsing what people type** ([`src/shared/money.ts`](src/shared/money.ts)): `,` and `.` both work as the decimal separator, spaces as thousands separators; more decimals than a field holds is an error, never a silent rounding. Display: `1 234,56 грн` / `UAH 1,234.56` with non-breaking spaces.
- **Admin API** (`/api/bill-kinds`, `/flats`, `/services`, `/meters`, `/tariffs`): every body is validated with zod (shared with the forms in [`src/shared/schemas.ts`](src/shared/schemas.ts)); unknown fields are rejected; errors are stable codes (`service_exists`, `tariff_in_use`, `method_change_needs_confirm`, field-level `issues`) that the UI translates. A meter's starting values lock once readings exist; a tariff can be deleted only while no saved entry falls in its period; changing a service's calculation method after entries exist needs an explicit confirmation (old entries keep their saved amounts). Replacing a meter is one D1 transaction: add the new meter, retire the old one and link it.
- **Entries** (`/api/entries`): saving runs the shared calculation engine on the server (the form's live preview uses the same code), stores snapshots on every reading, and recalculates the following entry of each affected meter and zone, all in one D1 batch (one transaction). The response lists every other entry whose amount changed, and the page shows that list. Adding an entry between two others, changing a date, editing or deleting all go through the same chain recalculation; an edit that would make a later reading lower than an earlier one is refused (`next_entry_negative`). Deletes are soft (`deleted_at`).
- **Statistics** (`/api/stats/overview`, `/api/stats/flat/:id`) are plain SQL aggregations over non-deleted entries of non-archived flats, grouped by `period` (the month of the check date). A test seeds two years of sample data and compares every number with independent SQL written against `checked_on` date ranges.
- **Charts** (Recharts) load as a separate chunk only on pages that show them. Colours come from a validated colour-blind-safe palette (fixed order: colour follows the flat, never its rank); every chart has a text legend, hover tooltips, and a table view; last year is a dashed grey line so this year stands out.
- **Languages**: every UI text lives in `src/web/i18n/uk.json` / `en.json`; a test checks both files have the same keys (Ukrainian with all four plural forms), that every key the code uses exists, and that every API error code has a message. **УКР / ENG** and text size **A / A+ / A++** are saved per user (`PATCH /api/me`) and remembered on the device, so a page opens in the right language without flashing the other one.
- **Accessibility**: Lighthouse accessibility **100** on every page; axe (WCAG 2.2 AA + best practices) clean on states Lighthouse can't reach (open entry dialog, field errors, open setup forms, charts as tables, English at A++). No horizontal scrolling at A++ on a 390 px phone, at A++ with 200% browser zoom, or at 320 px. Layouts flow by content rather than `rem` breakpoints, because media queries ignore the app's own text size.
- **Meter photo → reading** (`POST /api/ai/read-meter`): the browser shrinks the photo (longest side 1280 px, JPEG); the Worker sends it to a Workers AI vision model with a prompt that explains the meter conventions (black digits = whole m³, red = decimals; T1 = day, T2 = night on two-zone electricity meters) and a strict JSON schema for the answer. The server then checks the number: it must parse, not be below the previous reading, and not jump by more than 10× this meter's average consumption. Otherwise it comes back as low confidence with the reason. The form **pre-fills and highlights the value but never saves on its own**; a reading saved unchanged from a photo gets `source = 'photo_ai'`. **Photos are not stored.**
  - **Model:** `@cf/qwen/qwen3.8-27b` (set in `wrangler.jsonc` as `AI_MODEL`, so it can be swapped without code changes; `@cf/meta/llama-4-scout-17b-16e-instruct` is the alternative with strict-JSON support). Chosen for its digit reading (OCR), strict JSON output, and no licence-acceptance step (the Llama models need one). Tested on rendered water, two-zone LCD and mechanical electricity meters, including tilted, blurred and glare-covered versions: all read exactly; with the wrong register on screen it declines instead of guessing.
  - **Free tier:** about 90 Neurons per photo (~1,500 input + ~100 output tokens), against 10,000 free Neurons a day. `AI_DAILY_CAP` (default 50 a day, counted atomically in `ai_usage`, UTC days like the free allocation) keeps it far below that. When the cap or the allocation is used up, the form says so and manual entry keeps working.
- **Installable app (PWA)**: `public/manifest.webmanifest` (standalone, brand colours, normal and maskable icons rendered from `public/icons/icon.svg` by `scripts/make-icons.mjs`) and a small service worker (`public/sw.js`) that caches **only the app shell**: pages are network-first (so every deploy shows up at once, and the Cloudflare Access login redirect passes through untouched), built `/assets/*` files are cache-first (their names change with their content), and `/api/*` is never cached, so bills are always live. Offline, the app still opens and a notice explains that data will load once the connection is back. The manifest link uses `crossorigin="use-credentials"` because it sits behind Access. `_headers` makes browsers re-check `sw.js` and the manifest on every visit.
- **Backup** (Settings → Backup): `GET /api/export.zip` returns a ZIP with `homeiq.json` (every row of every table, for restoring) and `entries.csv` / `readings.csv` (UTF-8 with BOM, so Excel shows Cyrillic; plain decimals; cells that a spreadsheet would run as formulas are prefixed with `'`). The ZIP is written by a 150-line dependency-free module (`src/shared/zip.ts`). `POST /api/import` restores such a file (or a bare `homeiq.json`) **only into an empty database**, so it can never overwrite real data. It validates the file with zod (unknown columns are refused), keeps every id (entry order and meter replacements stay exactly as they were), matches users by email, and writes everything in **one D1 batch**: a broken reference rolls the whole import back. Each table goes in through `INSERT … SELECT FROM json_each(?)`, a handful of statements however much data there is, which keeps far below D1's per-request query limit. One list of columns per table (`src/shared/backup.ts`) drives the export, the validation and the import. A test restores a seeded database into a fresh one and compares every table.
- **Migrations are append-only**: `0001_users`, `0002_schema`, `0003_seed_bill_kinds`. Each deploy applies new ones before the new code goes live.

## Free-tier limits (Cloudflare Free plan, checked 2026-12-03)

| Service | Limit | HomeIQ usage |
|---|---|---|
| Workers | 100,000 requests/day, 10 ms CPU per request; static asset requests free and unlimited | A few hundred API calls a day at most |
| D1 | 5 M rows read/day, 100 k rows written/day, 500 MB per database, Time Travel 7 days | Tiny: a few dozen entries a month |
| Workers AI | 10,000 Neurons/day (requests fail after that on the Free plan) | Meter photos: ~90 Neurons each, capped at 50 a day (≈ 4,500 Neurons at most) |
| Workers Builds | 3,000 build minutes/month, 1 concurrent build | About 1 minute per deploy |
| Cloudflare Access | Free Zero Trust plan | 2 users |

Sources: [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/), [D1 limits](https://developers.cloudflare.com/d1/platform/limits/), [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/), [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/), [Workers Builds limits](https://developers.cloudflare.com/workers/ci-cd/builds/limits-and-pricing/).

## Develop locally

Needs Node.js 22+.

```sh
npm install
cp .dev.vars.example .dev.vars   # dev login bypass: you are DEV_USER_EMAIL
npm run db:migrate:local
npm run dev                      # http://localhost:5173
npm run seed:sample -- http://localhost:5173   # optional: two years of sample data (local only)
npm test
npm run typecheck
```

## Set up production (once)

1. **D1:** `npx wrangler d1 create homeiq-db --location eeur`, put its id in `wrangler.jsonc`.
2. **Cloudflare Access:** Zero Trust → Access → Applications → Add → Self-hosted. Domain `homeiq.yanasworks.com` (whole hostname, no path). Policy: Allow → Emails → the two users. Login method: One-time PIN. Copy the application's **Audience (AUD) tag**.
3. **Worker secrets:** `npx wrangler secret put ACCESS_TEAM_DOMAIN` (e.g. `yourteam.cloudflareaccess.com`), `ACCESS_AUD`, and `ALLOWED_EMAILS` (comma-separated).
4. **Workers Builds:** Workers & Pages → `homeiq` → Settings → Build → Connect the GitHub repo. Branch `main`, build command `npm run build`, deploy command `npm run deploy` (applies D1 migrations, then deploys). Give the build's API token **Account → D1 → Edit** as well, because the token Cloudflare creates automatically has no D1 permission.

Users and their access are managed in Cloudflare Access; to add or remove a person, change both the Access policy and `ALLOWED_EMAILS`.

## Install on a phone

- **Android (Chrome):** open `homeiq.yanasworks.com`, log in, then menu ⋮ → **Add to Home screen** → **Install**.
- **iPhone (Safari):** open the site, log in, then Share → **Add to Home Screen**.

The app opens full-screen from its icon. The Access login lasts as long as the Access application's session duration; after that it asks for the email code again.

## Backups and restoring

1. **Undo a recent mistake:** D1 Time Travel keeps 7 days. `npx wrangler d1 time-travel info homeiq-db` shows the current bookmark; `npx wrangler d1 time-travel restore homeiq-db --timestamp=2026-12-18T10:00:00Z` puts the database back to that moment (it overwrites everything after it).
2. **Keep your own copy:** Settings → Backup → **Download copy**, for example once a month. Keep the ZIP somewhere safe (it contains the two users' emails).
3. **Restore a copy into a new database:**
   1. `npx wrangler d1 create homeiq-db-restored --location eeur` and put the new id in `wrangler.jsonc` (and the name in the `db:migrate:*` scripts if it differs).
   2. Merge that change, so Workers Builds applies the migrations to the empty database and deploys.
   3. Open the app → Settings → Backup → **Restore from a copy**, choose the ZIP. The page shows how many flats, services, bills and readings were restored.

To try it locally: `npm run dev`, download a copy, stop the server, move `.wrangler/state` aside, `npm run db:migrate:local`, start again and restore.

## License

MIT
