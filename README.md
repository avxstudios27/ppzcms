# PowerPlay Zone · Counter portal

Live Floor is the counter workspace at `/` and `/live-floor/`. Click a machine to start or manage a session. The Live Floor header opens Quick Sale. Daily register opens at `/daily-register/` from the sidebar and Recent payments. Customers opens at `/customers/`. The original entry form remains at `/new-entry/` for bookmarks and existing drafts. Authorized staff sign in with email and password.

## Run locally

Use Node.js 22.19 or newer.

```sh
npm ci
npm run dev -- --hostname 127.0.0.1
```

A loopback-only demo uses its own browser profile data and exercises both workflows without Supabase. Start it with `NEXT_PUBLIC_PPZ_LOCAL_DEMO=1 npm run dev -- --hostname 127.0.0.1`. Use a separate browser profile for fixtures and keep the demo flag out of Workers Builds.

## Supabase setup

1. In the Supabase project, open **SQL Editor → New query**. If Milestone 02 is already active, paste the complete [interactive counter migration](supabase/migrations/202612310003_interactive_counter.sql) and run it once. For a fresh test project, apply [the schema migration](supabase/migrations/202612310001_live_floor_schema.sql), [the operations migration](supabase/migrations/202612310002_live_floor_operations.sql), the interactive counter migration, and the Daily Register migration in that order. If the project already tracks these migrations through the Supabase CLI, use `supabase db push` for the pending migration. For an existing Milestone 03 project, apply only [the Daily Register migration](supabase/migrations/202612310004_daily_register.sql) in SQL Editor before publishing the updated static assets.
2. In **Authentication → Providers**, enable email/password and disable public email signups. In **Authentication → Users**, create the first staff account with a unique password. Confirm its email using the admin workflow and copy its Auth user UUID.
3. In SQL Editor, authorize the account. Replace the placeholder with the Auth user UUID.

   ```sql
   insert into public.ppz_staff_profiles (user_id)
   values ('<AUTH_USER_UUID>');
   ```

   A database administrator can revoke counter access by setting that profile’s `active` field to `false`. The browser cannot grant itself staff access.
4. Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` in `.env.local` and the Workers build environment. Use the public `sb_publishable_` key. Keep admin keys in the Supabase administrative environment.
5. In **Database → Publications**, verify that `public.ppz_orders` belongs to `supabase_realtime`. The schema migration adds the table when the publication already exists. The browser listens for changes to order revisions and fetches a staff-authorized snapshot after changes and reconnects.
6. Use **Table Editor → public → ppz_menu_products** as a database administrator to manage products. The migration seeds Maggi at `sell_paise = 5000` and `cost_paise = 2000`. Enter other confirmed products with a stable lowercase ID, name, selling price and cost in paise. Set `enabled = false` to hide a product from new sales. Existing food lines keep their original prices and costs.
7. If a staff account should also have historical food-cost access, run the following in SQL Editor with its Auth user UUID. The staff dashboard exposes selling prices. The owner-only `ppz_food_costs` function exposes stored unit costs to the authorized owner.

   ```sql
   update public.ppz_staff_profiles
   set is_owner = true
   where user_id = '<OWNER_AUTH_USER_UUID>';
   ```

8. In a test project, sign in on two devices with separate active staff users. Verify that both see changes to occupancy, both refresh after reconnecting, and only the first confirmed start can reserve a machine.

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

Connected means Supabase has acknowledged the Postgres Changes subscription and the counter has a current snapshot. If only Realtime drops, **Reconnecting** shows while the active tab refreshes every five seconds. If Supabase stops returning snapshots, the counter keeps timers and draft editing available and pauses financial writes until it can refresh again.

The browser suite serves `out/` on loopback. It uses installed Chrome on macOS and Playwright Chromium on other platforms. Install Chromium with `npx playwright install chromium` if needed. Each test profile is isolated. New entry’s existing screenshots and 11 Live Floor and drawer captures are written to `test-results/`. The Live Floor fixtures advance the JavaScript clock and exercise refresh, warning, expiry, and wake without waiting in real time. Run only those fixtures with `PPZ_FLOOR_ONLY=1 npm run test:browser` after a demo build.

To run the database checks against an isolated, in-memory PostgreSQL instance, install PGlite outside this repository and point the test runner at its module:

```sh
npm install --prefix /tmp/ppz-postgres-check @electric-sql/pglite
PPZ_PGLITE_MODULE=/tmp/ppz-postgres-check/node_modules/@electric-sql/pglite/dist/index.js node tests/database.mjs
```

### Test sounds and simulate expiry

Open **Enable sound** on Live floor, choose a volume, and select **Test sound**. The five-minute chime can be disabled separately. Desktop notifications have a separate permission prompt in the same dialog and work only while the browser can run the portal. The in-app panel remains available when desktop permission is denied. On wake or tab focus the portal reconciles elapsed deadlines.

The browser fixtures simulate expiry across tabs, including an alert over another customer’s food drawer. Expired machines stay occupied until the front desk confirms checkout or switches the machine on the same bill.

### Verify a customer visit

1. In a test project, start PS5 01 for 30 minutes. The bill starts at ₹70. Add two Maggi to that bill and check ₹170. Remove one with a reason and check ₹120.
2. Extend 30 minutes and verify ₹170 total. Record ₹50 UPI, then ₹120 cash. The bill should move from Partially paid to Paid. Add one Maggi and check ₹50 due.
3. Open **End play & checkout**. Confirm ₹50 received to release the machine and close the balance, or choose **End play, collect later** and verify that the bill remains under Outstanding bills.
4. Start three PS5s for two hours. The shared bill should be ₹720. Two Maggi bring it to ₹820. Extending PS5 02 alone by 30 minutes brings it to ₹890. Use **Add game** to add Pool or switch from an active machine on the same bill.
5. Open Quick Sale from the Live Floor header and sell six coins for ₹20. Test a food-only sale and attach a sale to an existing bill through **Charge to**. Check Recent Payments for the amount of each transaction and the current bill status.

In Supabase **Table Editor**, committed orders appear in `ppz_orders`, customers in `ppz_customers`, machine history in `ppz_sessions`, payments in `ppz_payments`, refunds in `ppz_refunds`, and food items and changes in `ppz_food_lines` and `ppz_food_adjustments`. Use `order_id` to find related rows. Older food and arcade entries are in `ppz_order_items`.

## Cloudflare Workers Static Assets

Workers serves the Next.js static export from `out/`. With the repository root as the Workers Builds root directory, use `npm run build` as the build command and `npx wrangler deploy --config wrangler.jsonc` as the deploy command.

## Milestone 03 files

- New drawer components: `src/features/live-floor/drawer-controls.tsx`, `entry-drawer.tsx`, and `manage-drawer.tsx`.
- Updated floor and shell: `src/app/live-floor.css`, `src/features/live-floor/live-floor.tsx`, `machine-card.tsx`, `extend-dialog.tsx`, and `src/components/portal/dialog.tsx`, `portal-app.tsx`, `portal-context.tsx`, and `sidebar.tsx`.
- Replaced the former `checkout-dialog.tsx`, `order-dialog.tsx`, and `order-summary.tsx` with drawer views.
- Updated drafts and alerts: `src/features/new-entry/bill-lines.tsx`, `new-entry.tsx`, `use-counter.ts`, and `src/features/notifications/notification-ui.tsx` and `provider.tsx`.
- Data and pricing: new `src/lib/food.ts`, updated `browser-counter.ts`, `counter-types.ts`, `floor.ts`, `order.ts`, `pricing.ts`, and `supabase/counter.ts`.
- Database: `supabase/migrations/202612310003_interactive_counter.sql`.
- Verification: `tests/browser.mjs`, `tests/connection-browser.mjs`, `tests/database.mjs`, and `tests/floor-browser.mjs`.


## Milestone 04 · Daily Register

The register reads existing orders, receipts, refunds and item snapshots. Apply [202612310004_daily_register.sql](supabase/migrations/202612310004_daily_register.sql) after the first three migrations. It adds staff-authorized day and bill queries and the indexes that support them. Collection uses the existing versioned payment transaction.

- Billed sales use the IST date on which the bill opened. Cash and UPI use the actual IST date of each payment or refund. An older bill collected today appears in **Payments for earlier bills**. Outstanding shows what is still due on bills opened on the selected date.
- Active staff can see phone numbers already available to them in the counter's staff-authorized bill data. The register reveals them on demand and keeps phone searches out of the URL and exports. The URL retains the selected date. In-progress register payment inputs stay in memory for the signed-in portal session.
- **Export CSV** is available to active staff profiles with `is_owner = true`. The database verifies that role for export requests. Loopback demo mode includes the export control for local review.
- Close day is outside this milestone because the existing project has no day-closure workflow or snapshot. Existing refund operations stay available through Live Floor.

To review on loopback, run `NEXT_PUBLIC_PPZ_LOCAL_DEMO=1 npm run dev -- --hostname 127.0.0.1` and open `/daily-register/`. Start a session or record a sale from Live Floor to populate the register in that browser. Run `PPZ_REGISTER_ONLY=1 npm run test:browser` after a demo static build for the register fixture and screenshots in `test-results/`. For the authenticated connection fixture, build with the test-only URL and key used in `tests/connection-browser.mjs` and run `PPZ_CHECK_CONNECTION=1 npm run test:browser`.

The register page, calendar, phone reveal, and bill drawer live in `src/app/daily-register/` and `src/features/daily-register/`. Date, ledger, and CSV rules live in `src/lib/register-date.ts` and `src/lib/register.ts`. Shared shell, floor links, payment fields, and repository changes reuse the current app and its single Realtime subscription. Register verification is in `tests/register.test.ts`, `tests/register-browser.mjs`, `tests/database.mjs`, and `tests/connection-browser.mjs`.


## Milestone 05 · Customers

After Milestone 04, run [202612310005_customers.sql](supabase/migrations/202612310005_customers.sql) once in Supabase **SQL Editor → New query** before publishing the updated assets. For a fresh test project, run all five migrations in filename order. The migration preserves every existing bill and customer ID. It copies existing names and numbers into a private bill snapshot, then uses those snapshots for historical display. The same staff gate protects the directory, profile, suggestions and on-demand phone reveal.

- A visit is one saved order. Sessions, food, extensions, switches and later receipts stay on that visit. Top activity counts a category once per visit and uses its most recent occurrence to break ties. Profile billing and outstanding use the saved bill totals and balances.
- Staff explicitly select a returning customer. An exact-number match prompts staff to choose a profile or confirm that a different customer shares the number. Name-only and phone-only visits remain available. An anonymous order uses an empty customer link and remains visible in Daily Register.
- Older Supabase bills retain their original links, including separate legacy records with matching names or numbers. Imported or local dated visits with a name and no trustworthy ID show **Unlinked** with a link to the original bill. Review those bills individually against confirmed customer information before any future relinking.
- Only the active staff session can request a saved phone number. Directory responses contain a phone-availability flag, suggestions contain a masked hint, and search terms stay in memory. The register payment drawer handles collection from a customer profile.

The new page, profile, date controls and creation drawer live under `src/app/customers/` and `src/features/customers/`. The sidebar, utility search and existing checkout drawers reuse the current portal components. The SQL, browser adapter and Supabase adapter implement the same customer identity rules.

For an isolated review, build with `NEXT_PUBLIC_PPZ_LOCAL_DEMO=1 npm run build` and run `PPZ_CUSTOMERS_ONLY=1 npm run test:browser`. Captures appear in `test-results/`. The PostgreSQL fixture covers migration permissions, repeat submissions, shared phones and visit totals. The authenticated browser fixture uses intercepted API responses. Hosted Supabase needs its own smoke test after applying the migration.
