# PowerPlay Zone · Milestone 01

The front-desk portal opens directly to New entry at `/new-entry/` and `/`.

## Run locally

Use Node.js 22.19 or newer.

```sh
npm ci
npm run dev -- --hostname 127.0.0.1
```

Open [New entry](http://localhost:3000/new-entry/). A fresh browser profile opens a blank order with the live India time. New order numbers increment within that browser profile.

## Review the reference states

```sh
npm run lint
npm run typecheck
npm test
npm run build
npm run test:browser
```

The browser command serves `out/` on loopback. It uses installed Chrome on macOS and Playwright Chromium on other platforms. Install Chromium with `npx playwright install chromium` if needed. Each browser test uses an isolated profile that is disposed of automatically.

The browser fixture freezes time at 31 December 2026, 4:30 PM IST and seeds Order #1042 as follows.

| State | How to reproduce | Capture |
| --- | --- | --- |
| Group entry | Enter Kinshuk, leave phone blank, select PS5 · 01, 02 and 03, then select 2 hours. The bill shows ₹720. | `test-results/02-group-entry.png` |
| Edit price | From the group entry, select **Edit price** and enter 650. The calculated price remains ₹720 and the preview shows a ₹70 discount. | `test-results/03-edit-price.png` |
| Custom session | From the original group entry, select **Custom**, choose PS5 · 01, set 75 minutes and ₹150, and enter “Non-standard duration” as the reason. The underlying bill stays ₹720 until you apply. | `test-results/23-custom-session.png` |

The capture script includes desktop comparisons with the supplied PNGs, plus 1366 × 768, 1280 × 800 and 390 × 844 checks. Original reference material lives in `design/`. Only the assets used by the portal are shipped.

## Data and billing

Drafts, orders, session timestamps, and Cash and UPI records are local to the browser profile and origin. This build records payments already received and provides no payment processing, verification, account access, or synchronization. The counter is for local review using fixture data. Use a fresh profile to start a separate review.

Pricing is calculated in integer paise in `src/lib/pricing.ts`. The local IndexedDB adapter implements `CounterRepository`. The order, session records, and payment records commit in one transaction, with an availability check immediately before the write. An order containing only food or coins can be saved with zero sessions. Extra controller charges are explicitly entered as totals and the quoted rates appear for reference.

## Cloudflare Workers Static Assets

The `ppzcms` Worker serves the Next.js static export from `out/`. With the repository root as the Workers Builds root directory, use `npm run build` as the build command and `npx wrangler deploy --config wrangler.jsonc` as the deploy command.

Validate the export locally before a release:

```sh
npm run build
npx wrangler deploy --dry-run
```
