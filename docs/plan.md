# HomeIQ — Implementation Plan

A free, bilingual (Ukrainian / English) web app for tracking utility bills across several flats: meter readings, per-flat tariffs, amounts to pay, payment status, comments and month-over-month / year-over-year statistics. Used from both phone and desktop by people with poor eyesight.

This document is the brief for Claude Code. Build in the phases at the end, in order, and check each phase's acceptance criteria before moving on.

---

## 1. Goals and constraints

- **Cost: $0/month.** Use only Cloudflare free-tier services. No paid APIs, no Supabase.
- **Users:** two people (the owner and her mom). Both have full access to everything, including Admin settings.
- **Devices:** one responsive web app that works well on phone and desktop and can be installed on a phone home screen (PWA).
- **Languages:** Ukrainian (default) and English, switchable by each user.
- **Accessibility first:** readable for a person with poor eyesight (see section 7).
- **Portfolio-quality:** clean code, a tested calculation engine, and a README that explains the design decisions.

### Out of scope for v1 (possible later)
- Bill photo → amount (AI)
- Questions in plain language
- Alerts / anomaly detection
- Telegram bot
- Storing meter photos

---

## 2. Tech stack

| Layer | Choice |
|---|---|
| Hosting | Cloudflare Workers with Static Assets (or Cloudflare Pages + Functions if simpler); one deploy serves both the frontend and the API |
| API | Hono (TypeScript) running on the Worker |
| Database | Cloudflare D1 (SQLite) with migrations in `migrations/` via `wrangler d1 migrations` (Drizzle ORM is fine if you prefer typed queries) |
| Frontend | Vite + React + TypeScript, React Router, TanStack Query |
| Charts | Recharts (or Chart.js), with readable sizes and labels |
| i18n | i18next + react-i18next, JSON dictionaries `uk.json` / `en.json` |
| Auth | Cloudflare Access (Zero Trust free plan), email one-time-code login, allowlist of 2 emails |
| AI | Workers AI vision model (free daily allocation) for meter photo → reading |
| Tests | Vitest; `@cloudflare/vitest-pool-workers` for API/DB tests |
| Deploy | Cloudflare git integration (Workers Builds) or GitHub Actions running `wrangler deploy` |
| Domain | Subdomain of the owner's Cloudflare domain, e.g. `bills.<domain>` (placeholder, confirm with the owner) |

Before relying on free-tier limits, check the current Cloudflare docs (Workers, D1, Workers AI, Access) and note them in the README.

---

## 3. Domain concepts

- **Bill kind** (`bill_kinds`): a global catalog managed in Admin: Cold water, Hot water, Electricity, Heating, Waste removal, ОСББ, Internet, and any others the user adds. Each one has a Ukrainian and an English name and a *default* calculation method.
- **Flat** (`flats`): a property. The user can add, rename and archive flats.
- **Flat service** (`flat_services`): a bill kind enabled for a specific flat. This is where the per-flat setup lives:
  - a custom display name (flats may call the same thing differently)
  - its own **calculation method** (it can differ from the bill kind's default; e.g. electricity is day/night in one flat and single-rate in another)
  - unit (m³, kWh, or none)
  - shown/hidden, sort order
- **Meter** (`meters`): a physical meter that belongs to a flat service. A flat service can have **several meters** (e.g. kitchen and bathroom cold-water meters); their charges are added together.
- **Tariff** (`tariffs`): price per unit for a flat service and zone, with an **effective-from date**. Tariffs differ per flat and change over time.
- **Entry** (`entries`): one bill record for a flat service on a given **check date**: amount in UAH, paid/unpaid, comment.
- **Reading** (`readings`): a meter value inside an entry (one per meter × zone).

### Calculation methods

| Code | Used for | Formula |
|---|---|---|
| `meter_single` | Cold water, hot water, single-rate electricity | Σ over meters of `(current − previous) × tariff` |
| `meter_day_night` | Two-zone electricity | Σ over meters of `(curDay − prevDay) × tariffDay + (curNight − prevNight) × tariffNight` |
| `manual_amount` | Heating, waste removal, ОСББ, internet | Amount typed in from the bill |

All results are in UAH.

### Which month an entry belongs to
Statistics use **the month of the check date** (`checked_on`). Store a generated column `period = strftime('%Y-%m', checked_on)` and index it.

---

## 4. Database schema (D1 / SQLite)

Money and quantities are stored as **integers** to avoid floating-point errors:
- amounts in **kopecks** (`amount_kop`): 165.00 UAH → `16500`
- tariffs in **1/10,000 UAH per unit** (`price_e4`): 4.32 UAH/kWh → `43200`
- meter values in **thousandths** (`value_milli`): 123.456 m³ → `123456`

`line_amount_kop = round(consumption_milli × price_e4 / 100000)`, rounded per line (half away from zero), then summed.

```sql
CREATE TABLE users (
  id            INTEGER PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  display_name  TEXT NOT NULL,
  locale        TEXT NOT NULL DEFAULT 'uk' CHECK (locale IN ('uk','en')),
  font_scale    INTEGER NOT NULL DEFAULT 100,   -- 100 / 125 / 150
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE bill_kinds (
  id                   INTEGER PRIMARY KEY,
  code                 TEXT NOT NULL UNIQUE,     -- 'cold_water', 'electricity', ...
  name_uk              TEXT NOT NULL,
  name_en              TEXT NOT NULL,
  default_calc_method  TEXT NOT NULL CHECK (default_calc_method IN ('meter_single','meter_day_night','manual_amount')),
  default_unit         TEXT,                     -- 'm3', 'kwh', NULL
  icon                 TEXT,
  sort_order           INTEGER NOT NULL DEFAULT 0,
  archived             INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE flats (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  address     TEXT,
  notes       TEXT,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  archived    INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE flat_services (
  id            INTEGER PRIMARY KEY,
  flat_id       INTEGER NOT NULL REFERENCES flats(id),
  bill_kind_id  INTEGER NOT NULL REFERENCES bill_kinds(id),
  custom_name   TEXT,                            -- NULL → use bill kind name in current locale
  calc_method   TEXT NOT NULL CHECK (calc_method IN ('meter_single','meter_day_night','manual_amount')),
  unit          TEXT,
  is_visible    INTEGER NOT NULL DEFAULT 1,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  notes         TEXT,                            -- provider, account no. as free text
  UNIQUE (flat_id, bill_kind_id, custom_name)
);

CREATE TABLE meters (
  id               INTEGER PRIMARY KEY,
  flat_service_id  INTEGER NOT NULL REFERENCES flat_services(id),
  label            TEXT NOT NULL,                -- 'Кухня', 'Ванна', 'Основний'
  serial_number    TEXT,
  installed_on     TEXT NOT NULL,                -- date
  initial_single_milli INTEGER,                  -- starting value (meter_single)
  initial_day_milli    INTEGER,                  -- starting values (meter_day_night)
  initial_night_milli  INTEGER,
  is_active        INTEGER NOT NULL DEFAULT 1,
  replaced_by_meter_id INTEGER REFERENCES meters(id)
);

CREATE TABLE tariffs (
  id               INTEGER PRIMARY KEY,
  flat_service_id  INTEGER NOT NULL REFERENCES flat_services(id),
  zone             TEXT NOT NULL CHECK (zone IN ('single','day','night')),
  price_e4         INTEGER NOT NULL CHECK (price_e4 >= 0),
  effective_from   TEXT NOT NULL,                -- date
  UNIQUE (flat_service_id, zone, effective_from)
);

CREATE TABLE entries (
  id               INTEGER PRIMARY KEY,
  flat_service_id  INTEGER NOT NULL REFERENCES flat_services(id),
  checked_on       TEXT NOT NULL,                -- date picked by the user
  period           TEXT GENERATED ALWAYS AS (strftime('%Y-%m', checked_on)) STORED,
  amount_kop       INTEGER NOT NULL,             -- calculated or manual
  is_paid          INTEGER NOT NULL DEFAULT 0,
  paid_on          TEXT,                         -- auto-set to today when marked paid, editable
  comment          TEXT,
  created_by       INTEGER REFERENCES users(id),
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by       INTEGER REFERENCES users(id),
  updated_at       TEXT NOT NULL DEFAULT (datetime('now')),
  deleted_at       TEXT                          -- soft delete
);
CREATE INDEX idx_entries_service_date ON entries(flat_service_id, checked_on);
CREATE INDEX idx_entries_period ON entries(period);

CREATE TABLE readings (
  id                  INTEGER PRIMARY KEY,
  entry_id            INTEGER NOT NULL REFERENCES entries(id),
  meter_id            INTEGER NOT NULL REFERENCES meters(id),
  zone                TEXT NOT NULL CHECK (zone IN ('single','day','night')),
  value_milli         INTEGER NOT NULL,
  prev_value_milli    INTEGER NOT NULL,          -- snapshot used for this calculation
  price_e4            INTEGER NOT NULL,          -- snapshot of tariff used
  consumption_milli   INTEGER NOT NULL,
  line_amount_kop     INTEGER NOT NULL,
  source              TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','photo_ai')),
  UNIQUE (entry_id, meter_id, zone)
);

CREATE TABLE ai_usage (                          -- daily cap for free tier
  day    TEXT PRIMARY KEY,
  calls  INTEGER NOT NULL DEFAULT 0
);
```

### Seed data
Bill kinds (uk / en / default method / unit):
- `cold_water`: Холодна вода / Cold water / `meter_single` / m³
- `hot_water`: Гаряча вода / Hot water / `meter_single` / m³
- `electricity`: Електроенергія / Electricity / `meter_day_night` / kWh
- `heating`: Опалення / Heating / `manual_amount`
- `waste_removal`: Вивіз сміття / Waste removal / `manual_amount`
- `osbb`: ОСББ / HOA (ОСББ) / `manual_amount`
- `internet`: Інтернет / Internet / `manual_amount`

Users: the two allowlisted emails (set as config/secret, not hard-coded in the repo).

---

## 5. Calculation rules (pure TypeScript module, fully unit-tested)

Put all calculation logic in `src/shared/calc.ts`, with no DB or HTTP code, so it can be tested in isolation.

1. **Previous value** for a meter + zone = the value from the latest non-deleted reading of that meter + zone with `checked_on` **before** the current entry's date. If there is none, use the meter's initial value.
2. **Tariff** = the tariff for that flat service + zone with the greatest `effective_from <= checked_on`. If there is none, block saving with a clear message ("Set a tariff in Admin first").
3. `consumption = current − previous`. If it is negative, block saving and suggest "Meter replaced?" (which links to the meter replacement flow).
4. Line amount per meter × zone (rounded to kopecks), then entry amount = sum of lines.
5. **Snapshots:** store `prev_value_milli` and `price_e4` on each reading. Changing a tariff later must **not** silently change saved entries.
6. **Editing or deleting a past entry:** recalculate the *next* entry for each affected meter + zone (its previous value has changed), and show a notice listing which entries were updated.
7. **Manual entries:** the amount is entered directly (two decimals, accept both `,` and `.` as the decimal separator).
8. **Meter replacement:** mark the old meter inactive and create a new meter with its own initial value and installation date. Readings for the new meter start from its initial value.
9. **Several entries in the same month** are allowed; statistics add them up by `period`.

### Required test cases (examples)
- Cold water: prev 120.500, cur 126.000, tariff 30.00 → 5.5 × 30.00 = **165.00 UAH**
- Two cold-water meters, same tariff 30.00: kitchen +3.000, bathroom +4.000 → **210.00 UAH**
- Electricity day/night: day 1000 → 1150 at 4.32 = 648.00; night 500 → 560 at 2.16 = 129.60 → **777.60 UAH**
- Single-rate electricity in another flat: 2000 → 2100 at 4.32 → **432.00 UAH**
- Tariff change: an entry dated before the new `effective_from` uses the old tariff; an entry on or after it uses the new one
- First reading of a meter uses its initial value as the previous value
- Negative consumption → validation error
- Editing a middle entry recalculates the following entry
- Rounding: 0.333 m³ × 30.17 → 10.05 UAH (check the half-away-from-zero rule)

---

## 6. Pages and UX

Top navigation (large, text labels, not just icons): **Огляд (Overview)** · **Квартири (Flats)** ▸ list · **Налаштування (Admin)** · language switch **УКР / ENG** · text size **A / A+ / A++**.

### 6.1 Overview dashboard `/`
- Year/month selector (defaults to the current month).
- Summary cards: **total for this month (all flats)**, **unpaid total and count**, **total for this year**.
- One card per flat: this month's total, how many items are paid and unpaid, button "Відкрити" (Open).
- **Unpaid list:** flat, bill, check date, amount, and a large "Позначити оплаченим" (Mark as paid) button.
- Charts:
  - monthly totals for the last 12 months, stacked by flat
  - this year vs last year, by month (year-over-year)
  - breakdown by bill kind for the selected year
- "+ Додати квартиру" (Add flat) button → creates a flat and opens its setup in Admin.

### 6.2 Flat page `/flats/:id`
- Header: flat name and address, this month's total, paid/unpaid status.
- **Current month section:** one large card per visible flat service, showing its last entry for this month (or "No entry yet"), amount, paid status, and an "Додати" (Add) button.
- **Add/edit entry form** (bottom sheet on phone, side panel or dialog on desktop):
  - **Check date:** native `<input type="date">` (large; shows the native date picker on phones and desktop), defaults to today.
  - For meter services: one block per active meter (label + unit) showing the **previous value and date** next to the input; for day/night, two inputs labelled "День" / "Ніч". Use `inputmode="decimal"`.
  - "📷 Сфотографувати лічильник" (Take a meter photo) button per input (see section 8).
  - **Live calculation preview:** e.g. `5,500 м³ × 30,00 грн = 165,00 грн`, per meter and in total, so the user can see exactly how the amount was calculated.
  - For manual services: amount field (грн).
  - Comment (multi-line).
  - "Оплачено" (Paid) toggle + paid date (auto-filled with today, editable).
  - Large Save / Cancel buttons; delete needs a confirmation.
- **History:** table/list filterable by year and bill, columns: date, bill, consumption (if metered), amount, paid ✓/✗ with text, comment indicator. Tap a row to edit. Paid/unpaid can be toggled directly from the list.
- **Flat statistics:** monthly total chart, consumption per metered service by month (m³ / kWh) with year-over-year comparison, yearly totals per bill.

### 6.3 Admin settings `/admin`
Tabs:
1. **Види рахунків (Bill kinds):** add/edit/archive; Ukrainian and English names, default calculation method, unit, order.
2. **Квартири (Flats):** add/rename/archive flats. For each flat:
   - **Services:** enable/disable bill kinds, custom name, calculation method (`meter_single` / `meter_day_night` / `manual_amount`), unit, visibility, order.
   - **Meters** (for metered services): add meter (label, serial number, installation date, initial value(s)), "Замінити лічильник" (Replace meter) flow.
   - **Tariffs** (per service and zone): history list with effective-from dates; "Новий тариф" (New tariff) adds a row (never overwrites old ones).
   - Warn when the calculation method changes on a service that already has entries (old entries stay as they were saved).
3. **Користувачі (Users):** display names, default language. Access itself is managed in Cloudflare Access (link to instructions in README).
4. **Дані (Data):** export everything as CSV (one file per table, zipped) and JSON; import JSON (for restore).

### 6.4 Empty and error states
- First launch: guide the user, "Add your first flat → enable bills → set tariffs → add a reading".
- Clear, friendly error messages in the selected language, never raw error codes.

---

## 7. Accessibility and readability (requirements)

- Base font size **18–20 px**; text size switch A (100%) / A+ (125%) / A++ (150%), saved per user. The layout must not break at 150% or at 200% browser zoom.
- High contrast: body text at least **7:1** (WCAG AAA), UI elements at least 4.5:1. Optional dark theme only if it keeps this contrast.
- Touch targets at least **48 × 48 px**, generous spacing, one main action per screen area.
- Never show status by colour alone: paid = green + "✓ Оплачено", unpaid = red + "✗ Не оплачено".
- Icons always come with a text label.
- A system font stack or a readable font with good Cyrillic support (e.g. Inter or Roboto); no thin weights.
- Visible keyboard focus, semantic HTML, `<label>` for every input, `aria-live` for the calculation preview and save confirmations.
- Numbers formatted for the locale: `1 234,56 грн` (uk) / `UAH 1,234.56` (en). Inputs accept `,` and `.`.
- Dates shown in the locale's format (`03.12.2026` for uk).
- Check with Lighthouse and axe: accessibility score ≥ 95.

---

## 8. Meter photo → reading (Workers AI, free)

Flow:
1. The user taps "📷" next to a reading input → `<input type="file" accept="image/*" capture="environment">` opens the camera on phones (or a file picker on desktop).
2. The frontend shrinks the image (longest side about 1280 px, JPEG) and sends it to `POST /api/ai/read-meter` together with: meter id, zone, unit, previous value.
3. The Worker checks the daily cap in `ai_usage` (e.g. 50 calls/day, configurable) and calls a Workers AI **vision** model. Choose the best free vision model currently listed in the Workers AI catalog (e.g. `@cf/meta/llama-3.2-11b-vision-instruct`; Llama models may need a one-time license-agreement request) and note the choice in the README.
4. The prompt asks for strict JSON only: `{ "value": "<digits with decimal point>", "confidence": "high|medium|low", "notes": "..." }`. Explain the black digits = whole units / red digits = decimals convention for water meters, and T1/T2 for electricity.
5. The Worker validates the result: it parses to a number, is ≥ the previous value, and the jump is plausible (e.g. < 10× the average monthly consumption). Otherwise it returns `low` confidence with a reason.
6. The frontend **pre-fills the input but never saves automatically**: it shows "Розпізнано: 126,000 — перевірте" (Recognised: 126.000 — please check), highlighted for confirmation. A reading saved this way gets `source = 'photo_ai'`.
7. Photos are **not stored** in v1.
8. When the daily cap or the free allocation is used up, show a friendly message and keep manual entry working.

---

## 9. Auth and security

- Put the whole hostname (app + `/api`) behind **Cloudflare Access** with email one-time-code login, allowlisting the two emails.
- In the Worker, **verify the `Cf-Access-Jwt-Assertion` JWT** (signature against the team's certs, audience tag, expiry). Don't rely on the header just being present. Map the email to `users`; reject unknown emails with 403.
- Keep the team domain, AUD tag and allowlist in Wrangler vars/secrets, not in the repo.
- Use parameterised queries only. Validate every input with zod.
- Local development: a `DEV_USER_EMAIL` bypass that only works when `ENVIRONMENT=dev`.

---

## 10. API (Hono, JSON, under `/api`)

```
GET    /api/me                         PATCH /api/me (locale, font_scale)
GET    /api/bill-kinds                 POST/PATCH /api/bill-kinds[/:id]
GET    /api/flats                      POST/PATCH /api/flats[/:id]
GET    /api/flats/:id/services         POST/PATCH /api/services[/:id]
GET    /api/services/:id/meters        POST/PATCH /api/meters[/:id]   POST /api/meters/:id/replace
GET    /api/services/:id/tariffs       POST /api/tariffs              DELETE /api/tariffs/:id (only if unused)
GET    /api/services/:id/previous?date=YYYY-MM-DD   → previous values per meter/zone + tariff in effect
GET    /api/entries?flat_id=&year=&service_id=
POST   /api/entries/preview            → calculation without saving
POST   /api/entries                    PATCH /api/entries/:id    DELETE /api/entries/:id (soft)
PATCH  /api/entries/:id/paid           { is_paid, paid_on }
GET    /api/stats/overview?year=&month=
GET    /api/stats/flat/:id?year=
POST   /api/ai/read-meter
GET    /api/export.zip                 POST /api/import
```

Statistics come from SQL aggregations over `entries` (non-deleted), grouped by `period`, flat and bill kind.

---

## 11. PWA, backup, deploy

- `manifest.webmanifest` (name "HomeIQ", icons, `display: standalone`, theme colours) and a minimal service worker that caches the app shell only (data is always fetched live; show an "offline" banner when there's no connection).
- Backups: D1 Time Travel (point-in-time restore) + the CSV/JSON export in Admin. Optional later: a monthly Cron Trigger that writes a JSON export to R2 (free tier).
- Environments: `dev` (local `wrangler dev` + local D1) and `prod`.
- Repo conventions: conventional commit messages; **do not add `Co-Authored-By` or other Claude attribution trailers to commits.**

---

## 12. Project structure

```
homeiq/
  migrations/              0001_init.sql, 0002_seed.sql
  src/
    worker/                index.ts (Hono app), routes/, auth.ts, db.ts, ai.ts
    shared/                calc.ts, money.ts (parse/format), types.ts, schemas.ts (zod)
    web/                   main.tsx, routes/, components/, i18n/{uk,en}.json, styles/
  test/                    calc.test.ts, api/*.test.ts
  wrangler.jsonc
  README.md
```

---

## 13. Build phases and acceptance criteria

**Phase 0 — Setup**
- Repo, Vite + React + Hono + Wrangler, D1 database (dev + prod), deploy pipeline, subdomain connected, Cloudflare Access in front.
- ✅ The "Hello" page is deployed on the subdomain and only reachable after email-code login; `/api/me` returns the logged-in user.

**Phase 1 — Data model and calculation engine**
- Migrations + seed, `calc.ts`, `money.ts`.
- ✅ All test cases in section 5 pass.

**Phase 2 — Admin settings**
- Bill kinds, flats, services (custom name, calculation method, visibility), meters (incl. replacement), tariffs with effective dates.
- ✅ Can set up: flat A with cold + hot water (2 cold meters), day/night electricity, heating, ОСББ; flat B with single-rate electricity and internet, using its own names and tariffs.

**Phase 3 — Flat page: entries**
- Add/edit/delete entries, previous values shown, live preview, date picker, comment, paid toggle, history list.
- ✅ Amounts match the section 5 examples; editing a past entry recalculates the next one and shows a notice; works on a phone-sized screen.

**Phase 4 — Statistics**
- Overview dashboard + flat statistics (monthly, year-over-year, by bill kind, unpaid list).
- ✅ Numbers match a manual SQL check on seeded sample data covering 2 years.

**Phase 5 — i18n and accessibility pass**
- All UI text in `uk.json` / `en.json` (no hard-coded strings), locale formatting, text size switch.
- ✅ Language switch persists per user; Lighthouse accessibility ≥ 95 on all pages; nothing breaks at A++ size / 200% zoom.

**Phase 6 — Meter photo → reading**
- `/api/ai/read-meter`, daily cap, confirm-before-save UI.
- ✅ Correctly reads clear photos of a water meter and an electricity meter in testing; out-of-range results are flagged; manual entry still works when the cap is reached.

**Phase 7 — PWA, export, README**
- Manifest + service worker, CSV/JSON export and import, README with screenshots, architecture diagram, design decisions (integer money, tariff versioning, snapshots, free-tier choices, AI confirm-before-save), and setup instructions.
- ✅ Installs on a phone home screen; an export → import into a fresh DB restores all data.

---

## 14. Glossary (UI terms)

| Українська | English |
|---|---|
| Огляд | Overview |
| Квартира / Квартири | Flat / Flats |
| Налаштування | Settings (Admin) |
| Вид рахунку | Bill kind |
| Лічильник | Meter |
| Показник / Показники | Reading / Readings |
| Попередній показник | Previous reading |
| Тариф | Tariff |
| День / Ніч | Day / Night |
| Діє з | Effective from |
| Дата перевірки | Check date |
| Сума до сплати | Amount to pay |
| Оплачено / Не оплачено | Paid / Unpaid |
| Дата оплати | Payment date |
| Коментар | Comment |
| Спожито | Consumption |
| Замінити лічильник | Replace meter |
| Холодна вода / Гаряча вода | Cold water / Hot water |
| Електроенергія | Electricity |
| Опалення | Heating |
| Вивіз сміття | Waste removal |
| ОСББ | HOA (ОСББ) |
| Інтернет | Internet |
