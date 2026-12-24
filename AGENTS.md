# AGENTS.md

Offline-first PWA kasir/keuangan untuk warung, aplikasi "Kiosku" (data contoh menu ayam goreng; Indonesian UI, React 19 + TypeScript strict + Vite + Tailwind 4 + Dexie/IndexedDB, optional Supabase sync). No README or linter; verify with tests and `tsc`.

## Commands

- `npm run dev` — Vite dev server.
- `npm test` — runs `TZ=Asia/Jakarta vitest run`. Keep that TZ: date tests depend on local-day boundaries.
- `npm test -- src/db/actions.test.ts` or `npx vitest run -t "pattern"` — focused test.
- `npm run build` — `tsc --noEmit && vite build`. No separate typecheck/lint script.
- Node version: `22.14.0` (`.node-version`).

## Architecture & conventions

- UI copy, error messages, comments, and test names are Indonesian. Keep new user-facing text in Indonesian; business error codes are SCREAMING_SNAKE_CASE (`ActionErrorCode` in `src/db/actions.ts`).
- All mutations go through `src/db/actions.ts`, not direct Dexie writes from pages. Each mutation writes the record and enqueues sync via `enqueueSync`/`saveRecord` inside the **same** Dexie `rw` transaction that includes `db.sync_queue`.
- Money is integer rupiah (`isValidMoney`); stock quantities may be fractional (e.g. `2.5 kg`).
- Never `await` Web Crypto (e.g. `hashPin`) inside an open Dexie transaction — it closes the IndexedDB transaction. Compute it beforehand (see `buildSeedRecords` in `src/db/seed.ts`).
- Dexie schema/versions live in `src/db/dexie.ts`. IndexedDB cannot index boolean fields; filter `is_active`/`is_available` with `.filter()` instead.
- `supabase` is `null` when `.env` lacks URL/key, and the app runs fully in Local Mode. Never put a `service_role`/`sb_secret_` key in `VITE_*` env.

## Sync & database changes

- Local Dexie is the source of truth; cloud sync is push-from-`sync_queue` plus pull via `server_updated_at` (server clock, not client `updated_at`). Keep `PUSH_TABLE_ORDER` in `src/lib/sync.ts` parent-before-child to match FK order.
- `supabase/schema.sql` is applied manually in the Supabase SQL Editor and is idempotent (no migration tool). Adding/changing synced data requires updating all of: `src/types/models.ts`, `src/db/dexie.ts`, `src/db/actions.ts`, `src/db/seed.ts`/`backup.ts` if relevant, `src/lib/sync.ts`, and `supabase/schema.sql` (table, trigger, grants, RLS policy — there is no DELETE grant).
- Pulled `timestamptz` values must be normalized with `new Date(value).toISOString()` before storing in Dexie.

## Tests

- Vitest runs in `node` with `fake-indexeddb` (`src/test/setup.ts`), and `vite.config.ts` blanks all Supabase env vars so tests never touch a real project.
- DB tests reset state with `await db.delete(); await db.open()` in `beforeEach`.
- No jsdom/Testing Library: component tests use `renderToStaticMarkup` from `react-dom/server`, and sync tests inject a `FakeRemote` implementing `SyncRemote`/`ChangeRemote` rather than mocking Supabase modules.
