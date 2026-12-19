# HomeIQ: Claude Code instructions

Bilingual (Ukrainian default, English) utility-bill tracker for several flats: meter readings, per-flat tariffs, amounts, payment status, statistics. Used by the owner and her mom (non-technical), mostly on phones; also a portfolio piece. It is **public**: anyone with the link opens it without a login (the owner's decision, no sensitive data). Readability and obviousness are requirements, not polish. The look is defined in `DESIGN.md`. The full brief and build phases: `docs/plan.md`. Follow the phases in order and check each one's acceptance criteria.

## Layout

| Path | What |
|---|---|
| `src/worker/` | Hono API on Cloudflare Workers (`index.ts`, `auth.ts`, `access.ts`, `db.ts`, `routes/`) |
| `src/shared/` | Code used by both sides: types, later `calc.ts` / `money.ts` / zod schemas. No DB or HTTP code in `calc.ts`. |
| `src/web/` | React app (Vite, React Router, TanStack Query, i18next). Own `tsconfig.json` with DOM types. |
| `migrations/` | D1 migrations, append-only |
| `test/` | Vitest in the Workers runtime (`@cloudflare/vitest-plugin`), fresh local D1 per file |
| `docs/plan.md` | The product brief and phases |

## Commands

```sh
npm run dev               # app + API on http://localhost:5173 (first copy .dev.vars.example to .dev.vars)
npm test                  # all tests
npm run typecheck         # Worker + web
npm run build             # production build into dist/
npm run db:migrate:local  # apply migrations to the local D1
npm run types             # regenerate src/worker/worker-configuration.d.ts after editing wrangler.jsonc
```

## Rules for this project

- **$0/month.** Cloudflare free tier only; check the limits table in `README.md` before adding anything that reads or writes a lot.
- **Money and quantities are integers**: kopecks (`amount_kop`), tariffs in 1/10,000 UAH (`price_e4`), meter values in thousandths (`value_milli`). Never floats in storage or calculations.
- **One flat service can have several meters** (e.g. kitchen + bathroom cold water). They share the service's tariff; their line amounts are summed into one entry.
- **Saved readings keep snapshots** (`prev_value_milli`, `price_e4`); later tariff changes never change saved entries.
- **Migrations are append-only**: add `migrations/000N_*.sql`, never edit one already applied. Workers Builds applies them on deploy (`npm run deploy`).
- **Access**: `PUBLIC_MODE` = `"on"` in `wrangler.jsonc` makes everyone the one shared family account (`family@homeiq.public`), no login. Any other value brings back the Cloudflare Access check (`src/worker/access.ts`, JWT verified in the Worker; `DEV_USER_EMAIL` bypass only when `ENVIRONMENT=dev`). Keep that code path working and tested. Language and text size are saved per device (`src/web/prefs.ts`), not per user.
- **Bound SQL parameters only; validate every input with zod.**
- **No hard-coded UI text**: everything goes in `src/web/i18n/uk.json` and `en.json`. API errors are stable codes (`{ "error": "code" }`) that the UI translates.
- **Accessibility**: base font 17 px, body text contrast ≥ 7:1, touch targets ≥ 44 px, status never by colour alone (icon + words), a `<label>` for every input, works at A++ and 200% zoom, and on 390 px and 320 px phones.
- **Secrets** (`ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, `ALLOWED_EMAILS`, only used when `PUBLIC_MODE` is off) are Worker secrets, never in the repo. The users' emails never go in the repo.
- **Flow:** branch → typecheck + tests → commit → PR → the owner merges → Workers Builds deploys `main` to https://homeiq.yanasworks.com.
- **Meter photos**: the AI result only pre-fills the form; never save it automatically. Photos are never stored. Tests use `aiDeps.run` (fake model); real-model checks use `wrangler dev` (the AI binding is always remote and spends the free daily Neurons, so keep them few).
- **Backup format** (`src/shared/backup.ts`): a migration that adds a table or column must add it to `BACKUP_TABLES` too (a test fails otherwise). Import only ever writes into an empty database.
- **Service worker** (`public/sw.js`) caches the app shell only, never `/api`. Bump its cache names when changing its caching rules.
- Check UI changes with headless Chrome screenshots (390 px phone and desktop) before opening a PR, and follow `DESIGN.md`.
- **Demo data**: `scripts/demo-data.ts` (three flats, 2025–2026, made-up addresses and Kyiv-like tariffs); `npm run seed:demo -- http://localhost:5173` fills a local dev server only.
