# PowerPlay Zone · Counter portal

Live floor opens at `/` and `/live-floor/`. New entry is at `/new-entry/`. Authorized staff sign in with email and password.

## Run locally

Use Node.js 22.19 or newer.

```sh
npm ci
npm run dev -- --hostname 127.0.0.1
```

A loopback-only demo uses its own browser profile data and exercises both workflows without Supabase. Start it with `NEXT_PUBLIC_PPZ_LOCAL_DEMO=1 npm run dev -- --hostname 127.0.0.1`. Use a separate browser profile for fixtures and keep the demo flag out of Workers Builds.

## Supabase setup

1. In a Supabase test project, apply [the schema migration](supabase/migrations/202612310001_live_floor_schema.sql) and then [the operations migration](supabase/migrations/202612310002_live_floor_operations.sql). Run each file in SQL Editor, or use `supabase db push` from a linked project after reviewing the migration history. The schema seeds the 12 physical machines and the five timed tariffs.
2. In **Authentication → Providers**, enable email/password and disable public email signups. In **Authentication → Users**, create the first staff account with a unique password. Confirm its email using the admin workflow and copy its Auth user UUID.
3. In SQL Editor, authorize the account. Replace the placeholder with the Auth user UUID.

   ```sql
   insert into public.ppz_staff_profiles (user_id)
   values ('<AUTH_USER_UUID>');
   ```

   A database administrator can revoke counter access by setting that profile’s `active` field to `false`. The browser cannot grant itself staff access.
4. Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` in `.env.local` and the Workers build environment. Use the public `sb_publishable_` key. Keep admin keys in the Supabase administrative environment.
5. In **Database → Publications**, verify that `public.ppz_orders` belongs to `supabase_realtime`. The schema migration adds the table when the publication already exists. The browser listens for changes to order revisions and fetches a staff-authorized snapshot after changes and reconnects.
6. Start the app and sign in at `/login/`. In the test project, use separate staff profiles on two devices to verify machine availability, a session extension, payment, sign-out, and reconnect. Run these checks before applying the migrations to the café’s project.

[Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security) and authorized RPCs protect operational data. A partial unique index reserves each machine until play is explicitly ended. Order creation, extensions, payments, and session endings are transactional. Staff drafts remain in browser storage per signed-in account. Committed records live in PostgreSQL.

### Existing local records

The Milestone 01 browser database remains in place. Before switching a counter, record a cutover timestamp, close or reconcile in-flight sessions, and retain the old browser profile as a read-only reference. If historical records must be transferred, have an administrator review the local order IDs and payment ledger in a test project, then use a separate one-time import that records each legacy ID against a unique destination ID and verifies amounts before committing. Reuse that mapping on retries. The application never uploads old browser records at startup.

## Review and testing

```sh
npm run lint
npm run typecheck
npm test
npm audit
NEXT_PUBLIC_PPZ_LOCAL_DEMO=1 npm run build
npm run test:browser
npm run build
PPZ_CHECK_AUTH=1 npm run test:browser
npx wrangler deploy --dry-run
```

If the Realtime channel drops while authenticated Supabase requests still work, the counter refreshes every five seconds in the active tab and keeps order writes on the database. If Supabase requests fail, staff can continue editing the local draft while order writes pause.

The browser suite serves `out/` on loopback. It uses installed Chrome on macOS and Playwright Chromium on other platforms. Install Chromium with `npx playwright install chromium` if needed. Each test profile is isolated. New entry’s existing screenshots and the nine requested Live Floor captures and a split Checkout capture are written to `test-results/`. The Live Floor fixtures advance the JavaScript clock and exercise refresh, warning, expiry, and wake without waiting in real time. Run only those fixtures with `PPZ_FLOOR_ONLY=1 npm run test:browser` after a demo build.

To run the database checks against an isolated, in-memory PostgreSQL instance, install PGlite outside this repository and point the test runner at its module:

```sh
npm install --prefix /tmp/ppz-postgres-check @electric-sql/pglite
PPZ_PGLITE_MODULE=/tmp/ppz-postgres-check/node_modules/@electric-sql/pglite/dist/index.js node tests/database.mjs
```

### Test sounds and simulate expiry

Open **Enable sound** on Live floor, choose a volume, and select **Test sound**. The five-minute chime can be disabled separately. Desktop notifications have a separate permission prompt in the same dialog and work only while the browser can run the portal. The in-app panel remains available when desktop permission is denied. On wake or tab focus the portal reconciles elapsed deadlines.

The browser fixtures simulate a three-machine order at 4:30 PM IST, jump to the warning thresholds and expiry, and then extend it. Expiry leaves the machine occupied until **End play**. Payment and release are separate actions.

## Cloudflare Workers Static Assets

Workers serves the Next.js static export from `out/`. With the repository root as the Workers Builds root directory, use `npm run build` as the build command and `npx wrangler deploy --config wrangler.jsonc` as the deploy command.

## Milestone 02 implementation files

- Routes and styles in `src/app/page.tsx`, `layout.tsx`, `live-floor/page.tsx`, `login/page.tsx`, `new-entry/page.tsx`, and `live-floor.css`.
- Shared shell and authentication in `src/components/portal/portal-app.tsx`, `portal-context.tsx`, `sidebar.tsx`, `top-bar.tsx`, `portal-shell.tsx`, `dialog.tsx`, and `load-artwork.ts`.
- Workflows in `src/features/live-floor/`, `src/features/notifications/`, and the New entry `new-entry.tsx`, `extra-dialogs.tsx`, and `use-counter.ts`.
- Shared data and business rules in `src/lib/supabase/`, `browser-counter.ts`, `counter-types.ts`, `catalog.ts` (reused), `floor.ts`, `floor-clock.ts`, `order.ts`, and `pricing.ts`.
- PostgreSQL schema and operations in `supabase/migrations/`. Validation in `tests/live-floor.test.ts`, `tests/floor-browser.mjs`, `tests/database.mjs`, `tests/pricing.test.ts`, and `tests/browser.mjs`.
