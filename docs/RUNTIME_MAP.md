## Studio item artwork, 19 December 2026

Build `20261219-studio-1-staging` loads `src/retrade/item-match.js` before `item-photo.js`.
A working upload takes priority. Otherwise a local rule matches the listing title,
then the category (including legacy names), then a generic parcel. The 150 transparent
WebPs in `assets/items/studio/` are allowed by `config/assets.js` and cached on demand.
Data Saver lists and failed image requests use a small inline copy of the same parcel.
Artwork stays out of records and exports. Keep IDs, image paths, the public manifest
and matching fixtures in sync. Run `npm run check` to verify coverage and sizes.

## Dashboard and Sales charts, 19 December 2026

Build `20261219-trends-1-staging` keeps the money scale linear across
zero in `src/retrade/performance.js`. The Dashboard SVG uses that scale
and the shared reveal timing. It resumes the timeline after redraws.
`dashboard-style.css` reserves the same chart height as totals and category
counts change. Staging retains its own Sales renderer and auth binding.

## Dashboard and appearance, 19 December 2026

Build `20261219-dashboard-1-staging` loads `src/retrade/sheets.js` before the dashboard.
The dashboard uses `dashboard-plot.js` for the nested Bars and Line views.
The sales view retains its own renderer. `dashboard-style.js` loads before
the application starts and handles first sign-in and Settings → Appearance.
The dashboard defaults to Tint. The choice is scoped to the signed-in
account in this browser, independent of the app theme.

The matching dashboard-drawers, dashboard-plot and dashboard-style CSS
load after the existing app styles. Add uses a fixed viewport position
above 600px. Phones retain the centre action in the bottom navigation.
The shell, public asset list and service worker use the same build tag.

## Personal monitors, 18 December 2026

Build `20261218-personal-monitors-1-staging` adds two files to the
versioned public asset list. On first use, `renderMonitors` loads
`cloud.js`, `filters.js`, `pricing.js`, `personal.js` and `page.js` in that
order from `src/features/monitors/`. Pricing reads a fresh snapshot of
the signed-in user's sales through the application adapter. The worker
stores search settings with the existing recipe. The pricing preferences
migration preserves saved finds when only display settings change. See the
[staging handover](features/monitors/PERSONAL_SEARCHES_2026-12-18.md).

## Dashboard details and new items, 17 December 2026

The dashboard uses the accounting engine's cash refunds by refund date divided
by gross revenue for the same period. The detail also counts sales made in
the period that received a refund, including later returns. The summary
keeps these measures separate. Gross margin uses gross profit divided by
gross revenue. The period picker stays beside its trigger. Per sale and
Sales velocity expand independently. The category ring groups multiple
shares under 4% or a long tail and opens the matching revenue or units list.
The current FY line ends with a dotted projection when the month is
incomplete and the shared estimate differs from the amount so far.

The Add forms focus the first name input during the opening gesture. Long
expense labels keep their full text while the visible row uses an ellipsis.

## Dashboard layout and Add button, 17 December 2026

The installed iPhone header and search share the top inset in
`assets/styles/application.css`. In portrait on a phone with a status
bar inset, the 44px row places the shield and open search field about 36px
below that inset. The bottom navigation has a solid edge. It moves down
by up to 10px and stops at the native home indicator inset. The More sheet
and selection toolbar follow the same height. Zero-inset phones keep
their original spacing.

`assets/styles/retrade/navigation.css` places Add over the central phone slot.
Above 600px the app keeps a 50px circular button 28–36px from the corner
and leaves room beside the final column. The button opens the existing
page actions, including starting or resuming a sourcing run on Home.
The navigation browser test covers device insets, keyboard dismissal and
the switch between mobile and desktop.

The signed-in dashboard uses the styles in `assets/styles/retrade/`.
The scripts in `src/retrade/` render the existing summary and handle Add,
metric detail and local thumbnail fallbacks. The site asset allowlist
and script order are in `config/assets.js`. Bar and line views share
the period data from core, the daily series from `motion.js` and the
financial year projection from `polish.js`. The launch guard and the
isolated staging project binding still run before core starts.

# Account statements and report exports, 17 December 2026

Both account navigation paths use `statement-action.js`. It loads the statement
panel, accounting and adjustment modules from the site root in sequence. A
retry keeps the completed modules. The active account and signed-in owner are
checked before opening the panel. Paid on uses the original payment allocations.
Month, Year and Custom use the existing adjustment-aware statement builder.

`src/domain/report-engine.js` loads the PDF and Excel libraries listed in
`config/assets.js` from the same origin on demand. The worker caches these
versioned files on first use. Report data and generated documents stay out of
the static cache. `_writeRetradeWorkbook` adds the shared workbook styles after
SheetJS serialisation and preserves number formats and import column order.
`src/features/exports/documents.js` owns the PDF banner, drawn from the app
shield, and the text fallback. The annual summary continues onto a new page
when needed. The legacy payment download uses the same settlement renderer.

The partner-payment-statement, pdf-banners and report-pack browser tests cover
module retry under /dashboard/, real file downloads and read-only exports.

# Dashboard, Tax and payments, 17 December 2026

Revenue uses deep indigo in light mode and periwinkle in dark mode. Positive profit
uses green, with losses and refunds shown in coral. Theme changes apply to
the chart, keys and forecast. Core resets Tax to Profit & Loss on entry.
Changing dates or refreshing data keeps the chosen report open.

The partner Statement action loads the three statement modules in order
from the site root. The Paid on option reads the selected account's paid
settlements for one payment date, including the recorded item amounts
and credits. It defaults to today when the account has a payment today.
The transaction view can download an individual slip. No extra payment
is recorded by either export. The regression test runs at /dashboard/
with synthetic accounts and local libraries.

# Reconciliation history readers — 7 December 2026

Core `_saleReconciliationReason(itemId)` owns read-only membership checks for
purchase splitting and bulk sale changes. The existing staging seed uses an
empty JSON object for reconciliation allocations; the current UI producer uses
`[{itemId, amount}]`. Both are accepted without changing the cloud mapper or
stored JSON. Direct attached/target item references and array members remain
protected. Nonempty unsupported shapes or malformed members require review;
they cannot crash Stock rendering or silently enable a destructive action.
No reconciliation amounts, item history, financial calculations or pending
writes are rewritten. The runtime generation for this guard is
`20261207-mobile-resume-staging-4`.

`tests/reconciliation-guards.cjs` executes both real consumers and the current
reconciliation producer. Stock and sale-selection browser tests exercise the
legacy object shape, direct/member protection and untouched financial JSON.
The separate staging schema alignment for the existing optional item fields
`arrangement_model_override` and `partner_agreed_amount` was applied by
`20261207192132_staging_item_partner_columns.sql`, matching production's nullable
definitions and constraint. This presentation fix does not drop them from write
payloads; no business rows, ownership policies or triggers were rewritten.

# Mobile resume and bounded cloud reads — 7 December 2026

`index.html` owns the before-paint, durable welcome-completion decision. Core
owns authenticated startup and account-scoped safe route, filter and
scroll preferences on the staging origin, with a seven-day restoration window. A successful cloud
load is still required before revealing the workspace. `lifecycle.js` saves
settled UI state on hidden/pagehide and requests persistent origin storage,
when supported, for installed apps with a seven-day retry interval.

`src/platform/workspace-cache.js` owns one replaceable IndexedDB read snapshot
per origin: 4 MiB of serialized UTF-8 data and a 24-hour maximum age. Core
validates the signed-in owner, project, schema and current server revision
before reuse. Only complete, owner-validated, stable-revision cloud collections
are persisted. Cache rows are detached from mutable UI data; local edit,
session and read-generation fences prevent late publication. Format 2 rejects
snapshots containing signed image URLs, binary image payloads or historical
photo fields that would need lossy removal. Eligible historical JSON is kept
exact; old Format 1 snapshots are invalidated because they may already have
lost those fields. This cache is separate from the existing
pending-change recovery/outbox and never replaces its durability guarantees.
Core's `_workspaceCacheCanReuse` additionally requires the current owner's
durable and volatile outboxes to be empty and readable, both before and after
the asynchronous cache read. Pending recovery loads all server collections so
exact historical baseline comparisons use the full authoritative data.
The lossless-only policy also protects edits first created after a cache hit.
Malformed or unavailable queue storage fails closed for
cache reuse; it is never cleared by this policy.

The item revision owner now distinguishes a verified cloud revision of zero
from unknown metadata. `_validRevision` accepts only nonnegative safe integers
or their decimal digit strings; `knownRevisionFor` returns `null` for unknown.
A verified zero uses the existing conditional update/delete at revision zero.
The revision owner captures immutable zero-row JSON and server month only
during cloud hydration, before read-time and boot normalizers. Its proof map
shares the revision map's clear, rollback and deletion lifecycle. New zero-base
outbox entries carry that proof as `baseRevisionJson`, with owner and month;
the existing `baseItemJson` still owns business merge semantics. Both `initDB`
and `_v148RebasePendingIfNeeded` pass a one-use recovery context captured by
their successful load's `onCommit`, fenced by owner, session, load generation
and workspace identity. The outer stale-device guard compares that confirmed
baseline, so counted and uncounted startup repairs cannot invalidate a valid
pending edit. Missing or stale proof preserves the marked queue without
replaying it. Legacy unmarked zero entries remain subject to quarantine. No row
revision is bulk-renumbered, and existing SQL compare-and-swap guards remain in
force.

Core's foreground owner coalesces focus/visibility/pageshow/online signals,
checks the small sync clock first and reloads business collections only for a
newer revision. Visible clock polling uses 60 seconds with healthy Realtime
and five seconds while disconnected; hidden pages do not poll. The legacy full
read fallback is bounded to once per minute when the clock cannot be read.
Photo hydration reuses unexpired signed URLs and validates its account and
workspace before installing asynchronous results.

`sw.js` serves installed workspace HTML from its matching cached generation.
Updates retain the existing explicit activation flow; open forms are not
force-reloaded. Current and one previous asset generation are retained. APIs
and third-party photo galleries remain outside the service-worker asset cache.
The mobile-resume generation `20261207-mobile-resume-staging-3` completed its
checks and Pages deployment, recorded in
[PR #123](https://github.com/RETRADE-UK/RETRADE-STAGING/pull/123).
The preceding zero-revision follow-up
[PR #122](https://github.com/RETRADE-UK/RETRADE-STAGING/pull/122) completed
checks and Pages deployment. See
`docs/releases/MOBILE_RESUME_CAPACITY_2026-12-07.md` for the staging database
compaction, capacity measurements, test evidence and physical-device limits.

# Phone alert setup — 6 December 2026

`src/features/monitors/page.js` prepares worker/subscription/public-key state
before an explicit Enable click. The click starts browser subscription directly;
server confirmation remains necessary for an enabled audience. The same owner
provides configuration retry, iPhone installation help and a registered Finds
shortcut to alert settings. Shared and personal controls remain separate.

No script order, database or service ownership changes. The cache generation is
`20261206-alert-layout-staging`. See
`docs/features/monitors/PHONE_ALERT_SETUP_2026-12-06.md` for consent, lifecycle
and physical-device acceptance boundaries.

# Monitor resale estimates — 5 December 2026

`worker/monitors/src/engine/resale-guide.mjs` owns read-time, provisional resale
ranges and cost scenarios. The monitor service attaches its public projection
after shared-feed sanitization or personal ownership/rule checks. Existing
economic decisions, persistence, collection and push paths do not consume these
advisory grades. Distinct M50 generations and 15–45mm/multi-lens classification
remain with the existing camera classifier.

`src/features/monitors/page.js` owns card figures, evidence/cost disclosures and
the account/environment-scoped device selling-cost scenario. Its existing
history/filter refresh lifecycle preserves disclosures and draft filters.
The cache generation is `20261205-resale-guides-staging`; script loading order
is unchanged. See `docs/features/monitors/RESALE_GUIDES_2026-12-05.md` for
evidence coverage, cost assumptions, expiry and release checks.

# Listing view filters — 5 December 2026

`src/features/monitors/filters.js` owns pure filtering and sorting of loaded
listing rows. The existing authenticated monitor loader loads it between
`cloud.js` and `page.js`; all three remain on-demand assets. `page.js` owns
the brand picker, quick price bands, detailed form, loaded-result count and
account/environment-scoped device preferences. It reuses the existing history
and paging lifecycle. Polls preserve unfinished form edits and use the current
applied filters; the new-find action tests candidates against that same view.

The cache generation is `20261205-find-filters-staging`. See
`docs/features/monitors/FIND_FILTERS_2026-12-05.md` for exact scope and checks.
There is no database, service, collection, notification or accounting change.

# Shared camera listing alerts — 4 December 2026

`src/features/monitors/page.js` owns the explicit per-device shared-alert card,
in anonymous Finds and capability-gated registered Settings. Its permission
request follows the user's click; its status/test/disable operations remain
separate from personal monitor controls. The monitor service verifies the
caller and exposes only that user's shared device state and the public VAPID
key. New private device, ID-only seen and outbox records are owned by the
append-only shared-push migration. The existing collector provides future
eligible public listings; no additional search engine is started.

The service worker keeps the personal receipt wire format and forwards the
optional `shared` receipt channel to the same service endpoint. Validated item
alerts still open Vinted UK; tests reopen RETRADE. Public projection, original
expiry, device consent, endpoint reassignment and dispatch fences remain server
responsibilities. Shared and personal pushes share the bounded delivery budget.
The existing five-minute retention process includes the new private records.

The cache generation is `20261204-shared-listing-alerts-staging`; script order
and staging binding are unchanged. See
`docs/features/monitors/SHARED_LISTING_ALERTS_2026-12-04.md` for ownership, consent,
platform guidance and the distinction between automated tests and physical
phone delivery. The sections below describe the preceding releases.

# Live monitor feed in staging test accounts — 4 December 2026

`src/features/monitors/page.js` consumes the service-declared `demoFeed` mode
for authenticated anonymous staging accounts. It reuses the history renderer,
search, paging and refresh lifecycle while exposing only read-only listing
actions. `cloud.js` retains its authenticated session and account-change fences.
The service's separate `demoHistory` operation reads a service-only projection
of explicitly approved source monitors; it never substitutes another owner into
the personal history path. Private source configuration, strict public-field
projection, deduplication and original expiry belong to the additive database
migration. No extra collector, outbox or listing-copy store is introduced.

The cache generation is `20261204-monitor-demo-feed-staging`; script order and
the staging binding are unchanged. See
`docs/features/monitors/DEMO_LIVE_FEED_2026-12-04.md` for the contract and release
verification. The earlier generation below records the preceding release.

# Monitor freshness and retention — 4 December 2026

`src/features/monitors/page.js` owns visible-resume refreshes and the paginated
Show new finds action alongside its existing thirty-second saved-result poll.
The view fences asynchronous history updates and removes lifecycle listeners
on disposal. These reads do not trigger catalogue scans. The browser cache
generation is `20261204-monitor-fast-finds-staging`; script order is unchanged.
`tests/monitors/freshness-browser.cjs` is part of the existing monitor browser
suite. The append-only monitor listing retention migration owns seven-day
payload expiry, bounded private dedup identities and monitor scheduler log
cleanup; it does not own purchased stock or accounting. See
`docs/features/monitors/FAST_FINDS_2026-12-04.md` for source choice, validation,
deployment order and remaining operational evidence.

# Original public logo — 3 December 2026

The shared `brand()` in `marketing/site/layout.cjs` displays the original
`assets/brand/pdf-logo-dark-v1.png` artwork in the public header and footer.
Separate SVG viewports show the full shield and original wordmark, vertically
centred together. The wordmark viewport ends above the tagline. The source PNG
and its PDF layout remain unchanged; both views reuse the same image request.
`assets/landing/site.css` owns the lockup sizing and uses the shield alone in
the narrowest header. The two public stylesheet URLs carry the logo revision.

# Workspace hydration and account changes

Core reads the twelve business collections with an owner filter and a stable
primary-key cursor. Partner credits use the same reader. A first-page count
finishes small collections in one request. Larger collections are assembled
before sorting and publication, including when the API sets a lower row limit.
Each page has its own timeout. A failed read or malformed record keeps the
previous complete workspace and item revisions. A later sync picks up edits
that landed on the server while the tables were being read.

The signed-in owner and local edit generation guard passive refreshes. Pending
writes get the first opportunity to sync. A change made during a read defers
that refresh until a subsequent one. The accepted business snapshot is recorded
before photo URLs resolve. Account and stock terms are mapped from the same
rows as the rest of the workspace, including on cold starts before partner
views load.

Switching between users starts a fresh document. Default marketplace, shipping
presets, tax region and other income use owner-specific device keys. Existing
users recover their settings from the cloud or their own pending settings
outbox. Older device-only keys have no owner identifier and are left untouched.
The colour theme remains a device preference.

# Report libraries and staging release checks

Excel imports, spreadsheets and PDF statements share the on-demand loader in
`src/domain/report-engine.js`. The pinned browser files and licences live in
`assets/vendor/`. The asset manifest names each file. The service worker
caches these files on first use. The Data, tax export and PDF browser tests
use the same distributions served to users.

| Distribution | Upstream | Browser file SHA-256 |
| --- | --- | --- |
| SheetJS CE 0.20.3 | https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js | `cc015130aa8521e7f088f88898eba949ccdcbfb38df0bd129b44b7273c3a6f41` |
| jsPDF 4.2.1 | https://github.com/parallax/jsPDF/blob/v4.2.1/dist/jspdf.umd.min.js | `e6551fcdc32f09d6853b2c5126d18d01d9447e0da618a41a11ebeee0f6c20d54` |

For an upgrade, replace the versioned directory and licence, update the
manifest and test references, and run the import and export tests. The
staging Pages workflow calls the same safety and browser jobs as pull
requests before deploying the tested main commit.

# Camera monitor comparison — 3 December 2026

The monitor release uses cache generation 20261203-monitor-comparison-staging.
Monitor source modes and portable settings remain in
src/features/monitors/page.js; no script owner or loading order moves.
The server-only worker/monitors/src/tick.mjs owns bounded scheduler telemetry
and is excluded from public assets. See
docs/features/monitors/COMPARISON_TRIAL_2026-12-03.md for migration order,
source-budget semantics and operational limits.

# Public landing and sample workspace

The Pages build publishes `marketing/landing/landing1.html` at `/` and `/landing1/`.
The retired `/landing2/` address redirects to `/landing1/`. Authentication links
sent to the original root and old `/start/` links use `assets/landing/entry.js`.
The login, signup and dashboard routes share the signed-in workspace shell.

The public homepage opens the interactive Dashboard below its signup link.
`assets/landing/open.js` shows the current sandbox until the requested example
finishes rendering. The parent exposes one frame at a time and tells the
Dashboard when to play the app's reveal. In the visible demo, idle time prepares
the other tabs. Phones and modest devices keep one standby. When the browser
reports a fast connection, they also fetch the other public view files at low
priority. Save-Data, slow connections and very limited devices load examples
on selection. Taxes stays disabled. With JavaScript off,
the navigation opens screenshots. The sample item below the demo has a local, editable ledger. Its eBay sale fee and refund credit come from the accounting engine at build time. The ledger needs no image or network request.
`marketing/site/layout.cjs` owns public navigation, footer and informational
page metadata. It wraps the homepage and the fragments in `marketing/site/`
at build time. Each public route works as a direct static URL. The signup form
links to the same privacy notice and terms. The service worker keeps visited
public documents and their declared assets available individually when offline.
`config/assets.js` declares the URLs and assets. An uncached public document
gets the offline retry page.

`marketing/landing/build-previews.cjs` generates the four live examples under
`/landing1/preview/` using the app’s renderers, forms, calculations and styles.
Each sandboxed example has an opaque origin and a policy blocking data
connections. The app's auth boot, backend binding and service worker are
excluded. Example records and time come from the offline capture fixture.
Edits are held in the frame's memory. The four examples share content-hashed
core scripts and styles. Each optional view has its own script. Run
`npm run test:landing` to exercise the public flow in Chromium and WebKit.

# Stock purchase actions — 20 November 2026

`src/features/purchases/groups.js` owns shared purchase creation, payment assignment
and splitting one purchase into separate stock items. Stock selection and item
menus call this owner through stable core dispatchers. The old quantity-split
entry points open the current purchase review; they no longer clone parts,
listing charges or partner amounts. Core retains the normal item save/outbox,
revision guard and database mapper. Purchase links are cleared on duplication.

Cashflow groups acquisition outflows only by purchase identity and resolved
payment date. Per-item costs continue to own profit and tax calculations. A
mixed recorded/estimated group keeps its estimated-date flag, and transaction
details reopen the same live payment breakdown after inspecting an item.
The generation is `20261120-stock-purchases` (staging adds `-staging`).

The existing additive `20260928222715_purchase_groups.sql` migration was already
present in staging and was applied to live on 20 November 2026. The two nullable
identity columns and the existing nullable stock payment date were verified;
no business rows, costs, policies or date values were rewritten.

# Recorded sales bundles — 19 November 2026

Sales selection routes Bundle sales to the existing bundle order module. It joins
the selected live sale cycles, preserves actual receipts and listing fees, and
allocates the seller's new delivery cost by sold price using the existing penny
split. The accounting engine reads the grouped cycles for fees, profit and cash.
Each member stores its original delivery cost in refresh history so Separate sales
can restore the individual sales. Both actions use the normal item save and sync
path. There is no database migration.

# Independent cost duplicates — 13 November 2026

Core opens trip and expense duplicates as unsaved forms with an explicit Duplicate
button. Confirming creates a fresh ID through the existing add/save owner, copying
only editable values and fresh trip extras. Today is the initial date; the run is
None until explicitly selected, even with an active run. Cancel performs no write.

Cost forms bind edits to a stable record ID and the signed-in owner. A reordered
cloud snapshot cannot redirect a save to another entry; changed or deleted records
require reopening. Selecting None is respected by add/edit forms. Trip editing also
accepts extras-only trips, matching creation validation. Existing records are not
rewritten or unlinked automatically. No database migration is required.

Synthetic desktop/mobile Chromium and WebKit tests cover source immutability,
new IDs and outbox isolation, cancellation, date/run selection, extras, validation,
array replacement/reordering and stale/user-switch guards. Static generation:
`20261113-independent-cost-duplicates` (staging adds `-staging`).

---

# Page modules — 12 November 2026

The `20261112-page-modules` build (with `-staging` on staging) moves eight
presentation groups from `src/core/application.js` to `src/views/`. The original
function bodies are retained. Stable core functions dispatch to registered
implementations so existing accounting and presentation wrappers keep their
execution order. Shared data, saving, auth, calculations and mutation handlers
remain in core.

`src/platform/view-loader.js` owns module requests through the asset manifest.
Item, Stock, Sales, Sourcing, Accounts and Costs views load in the existing ordered
background queue after Dashboard is revealed. Tax and Data views load on first
use and are cached by the service worker on demand. Normal navigation waits for
its view; an early item opening can load its view directly. Concurrent requests
share one promise. Navigation/user changes cancel delayed render intents, and a
failed request offers a retry without reloading or replacing business data.

Current view functions are listed in `config/assets.js` under `views`, and each
file appears exactly once in `deferred` or `lazy`. Do not add the old function
body back into core or override its public wrapper in a view file. Add new
view-specific presentation beside its existing owner.

---

# Current startup and account ownership — 12 November 2026

The 12 November account ownership work remains in place. Its 30-minute intro
replay policy was superseded by the 7 December mobile-resume policy above:
completed welcomes remain quiet across new documents and long absences.
Normal foreground/focus and back-forward restoration preserve the actual page.

Accounts directory: `operations-dashboard.js` is the only list renderer. Core
uses a loading state until it is available. Account details build the current
balance directly; legacy hero/stock cards are no longer constructed. Six
obsolete presentation modules were removed after tracing their replacements.
Unchanged credit responses no longer rebuild the active page. Payment timing comes from core fields plus `arrangements-v2.js`. Visible account
credits remain in the transaction UI and statements; the hidden, repeatedly
created adjustment panel was removed. Accounting functions and database schema
are unchanged.

`page-unified-v1503.js` owns the final account presentation pass. It runs before
paint after a render and through one observer for later content updates, drains
its own mutation records, and preserves selection/collapse state. Statement,
nav and collapse finalizers no longer each observe the entire item subtree.

Route interactions expedite ordered feature loading after the dashboard is
ready, without waiting for decorative chart dwell. Foreground cache warming is
throttled to once per five minutes and respects Save-Data. Lazy partner scripts
use the current manifest generation instead of fixed historical versions.

Inactive `archive/` app copies and `.github/archive/` patch generators were
removed from both working trees; their source remains recoverable from Git
history. Migrations, repair history, tests and staging experiments are retained.
No archived source is required to build or run the app.

---

# Runtime ownership

## 12 November — partner balance

The payment allocation owner exposes a read-only partner position using recorded
cash payments, known outstanding item amounts, payment timing and account
credits. The arrangement owner supplies the per-sale entitlement used by the
account and its statement. Fixed payouts are earned once across returns and
resales. Upfront payments can precede earnings from sales.

The account UI renders the same figures in the account summary and the read-only
partner panel. RETRADE's actual and forecast profit sit in a separate disclosure
on the account. The asset generation is `20261112-partner-balance` with the usual
staging suffix.

## 2 November - verified trading cash dates

`_tradingCashEventsAll` provides receipt, selling-cost and refund cash events to
cashflow and HMRC/UC period reports. Explicit source coverage replaces only the
covered components; packaging, stock payments, settlements and management profit
retain their owners. Source allocations must conserve integer pennies globally.
Stale sale/return snapshots, duplicate allocations and invalid evidence fall back
to existing records and appear in reporting review notes. Reads never persist
evidence. Private source payloads and before/after snapshots stay outside Git.

Cash lifecycle diagnostics explicitly disable renewals in their synthetic fixture;
dedicated renewal tests retain calendar-boundary coverage.


## 1 November - explicit stock payment dates

`_itemPurchasePaymentDate` resolves a valid recorded `purchasePaidDate` for
own-stock and hybrid upfront acquisition cash and tax expenses. A missing
payment date retains the source-date estimate with a review note; an invalid
recorded payment date is excluded from dated reports until corrected. Listing
dates are not used as acquisition-payment evidence. The reader never backfills
data. Sourcing history, management stock costs, repair dates and supplier
settlement dates keep their existing meanings.

## 1 November - listing-charge reporting dates

`accounting-engine.js` exposes the pure `_listingFeeEventsAll` reader shared by
cashflow and HMRC/UC reports. The manual-relist owner in `cashflow/liabilities.js`
and the verified-charge/monthly-renewal owner in `relist-fees.js` extend that same
reader. Cashflow retains its existing repair hook; generating a report does not
repair, accrue or save records.

Cash-basis reports replace sale-matched listing allocations with the signed
charges/credits on their recorded dates, including unsold stock. Management item
profit keeps its existing allocation. Independent expenses remain independent;
matching an invoice to item charges requires evidence, not equal-amount guesses.
Timing review identifies undated listing entries, source-date fallbacks,
estimated renewal charges, estimated legacy sale dates and supplier payments
with unallocated balances. No additional supplier expense is inferred from an
unallocated payment.

## 1 November - monthly and selected-date reporting

Tax opens on Reports with one calendar month or custom date selector.
The three tabs are Profit & Loss (default), HMRC and Universal Credit. The mounted panels preserve
`data-report-basis` and `data-report-number`; only the selected panel is visible.
Core owns session-only selections, UC paid deduction inputs, assessment-date
confirmation, and the captured-snapshot format chooser. `tax.css` owns the
responsive layout; the core loading presentation mirrors one active statement.

`_buildReportPack` is a read-only presentation layer over the existing period
and management engines. It exposes separate UC entry categories, grouped HMRC
form-box working figures, conventional P&L, and numeric reconciliation. Software,
promotion charges, and explicitly labelled Return postage are reclassified for
reporting without editing saved records or changing profit. UC displays miles
as an input unit; the calculated allowance is included once in total expenses.
Unconfirmed assessment dates remain a labelled draft, and periods longer than
31 days keep an unavailable UC sheet while HMRC and P&L remain available.

The shared Download report pack chooser exports the captured UC, HMRC, Profit
and Loss, and Checks sections to PDF/CSV or named Excel sheets. Existing monthly,
annual and selected-range financial Excel downloads include the same named
sheets before their transaction detail. Annual reports use 6 April–5 April;
monthly HMRC values are labelled working figures. Single-basis legacy export
APIs remain supported, including the confirmation guard on UC-only downloads.
`tests/report-pack-browser.cjs` covers calculation conservation, form-box grouping,
miles/currency formatting, export snapshots, all formats, and the financial
workbook entrypoints. See `docs/REPORT_PACK.md` for reporting rules and ownership.

`accounting-engine.js` owns `_buildPeriodReport`: inclusive date validation,
cash-basis category totals, annual HMRC versus assessment-period UC mileage,
signed profit/loss and separate actual UC tax/NI/pension inputs. Business stock
funded personally remains a business cost. Undated acquisitions are excluded and
listed for review; listing dates no longer stand in for purchase dates. Supplier
refunds use a recorded receipt date, and attached trip expenses use their own
payment dates. Missing receipt evidence remains explicit rather than being saved
as an inferred date. Existing account-credit wrappers remain authoritative.

The shared expense taxonomy exposes Loan interest (Box 25). UC reports allow
at most GBP 41 of business loan interest per assessment period, with recorded,
allowed and excluded amounts in the review note; HMRC keeps its recorded
allowable interest. This follows GOV.UK's self-employed UC expenses guidance:
https://www.gov.uk/government/publications/universal-credit-for-the-self-employed/business-expenses-you-can-report-to-universal-credit-if-you-are-self-employed

`report-engine.js` exports a captured set of rows to CSV/Excel; `documents.js`
renders the same snapshot with the shared PDF brand header. These are reporting
worksheets, not submissions or UC award calculations. Annual overview, filing
guide and monthly annual breakdown remain available. No database migration or
business-data mutation is required.

`tests/tax-periods-browser.cjs` covers dates, losses, mileage, paid deductions,
refund/expense timing, snapshot isolation, responsive controls and all formats.
CI requires real downloads. `RETRADE_CAPTURE_BLOBS=1` is an explicit local-only
verification fallback for hosts whose browser download directory is blocked;
it checks the exact generated bytes and does not relax CI.

Policy references checked on 1 November 2026:
- https://www.gov.uk/simpler-income-tax-cash-basis/income-and-expenses-under-cash-basis
- https://www.gov.uk/simpler-income-tax-simplified-expenses/vehicles
- https://www.gov.uk/government/publications/universal-credit-for-the-self-employed/business-expenses-you-can-report-to-universal-credit-if-you-are-self-employed

Cache build: `20261101-tax-period-reports` with `-staging` for staging.

## 31 October — reimbursements and mileage

Management profit retains actual costs and excludes mileage allowances. HMRC cash-basis reports explicitly opt into annual mileage and exclude actual vehicle running costs when that method applies. UC mileage uses exact assessment dates and its own 833-mile bands. Account adjustment cash-refund applications create a supplier receipt and, when retained personally, an equal owner drawing; consumed credit cannot reduce another payment. Original supplier settlement history is retained. Synthetic tests cover cash, tax, account profit, date boundaries and mileage separation.


## 30 October - profit and cash bridge

Dashboard and comparison net profit use the same management P&L as reports, including dated stock write-offs and motor-method exclusions. Open-ended reports retain expenses, mileage and write-offs; numeric strings remain valid amounts. Public transport and parking have a separate Box 20 category so mileage does not suppress fares. Entry fees remain other business expenses. Owner funding and drawings remain outside profit.

Synthetic accounting browser regressions cover all-time and dated profit agreement, non-cash mileage, write-offs, fares and actual fuel exclusions. Cache build: `20261030-cash-profit-bridge` (staging adds its environment suffix).

## 30 October - statement fee evidence and monthly renewals

The accounting owner accepts verified statement fees only while the sale cycle,
platform, price and postage still match. Promotion edits invalidate the promotion
override. Refund credits match the stored return ID and amount. Private seller
receipts are not reduced by buyer protection a second time. The core mapper reads
both native JSON arrays and legacy string histories.

The existing relist owner records dated calendar-month renewal estimates from
29 October onward, respecting explicit free-fee policies, sold/returned state,
manual relist anchors and shared-listing penny allocation. Short months clamp the
day without losing the original anniversary. Estimates are labelled on the item
page; verified historical listing charges replace covered cash estimates.
The cash wrapper preserves manual relist dates and never charges a resale renewal
twice. Metadata does not become an undoable maintenance event.

No schema or environment-binding change. Synthetic regressions cover unchanged
sale evidence, refunds, history formats, anniversary dates, free listings,
shared pennies, resale P&L and dated cash. CI retains the existing browser suite.
Cache build: 20261030-ebay-evidence-renewals (staging adds -staging).

## 26 October - cash and historical accounting review

`accounting-engine.js` retains negative expense/trip refunds as dated cash
inflows. `cashflow/liabilities.js` no longer suppresses paid reconstructed
settlements: the engine already excludes their display-only ledger mirrors.
Canonical paid amounts, including non-cash credit reductions, remain authoritative.

The core loader's legacy `_backfillDateSoldAtReturn` hook no longer writes inferred
sale dates into return history. Missing evidence stays missing in storage;
calculation fallbacks are explicitly marked and never become persisted facts.
Loading or reviewing records must not manufacture a historical sale date.

Partner adjustment modules recognise allocated non-cash credits only when the
related sale, return or write-off is recognised, and apply cash-basis offsets
only to verified paid
transactions for the loaded user. Refund, stock, margin and relist calculations
remain in the accounting owner; the audit regression covers their boundaries.

`scripts/repairs/verified-supplier-refund.sql` documents the guarded,
parameterised repair method for a verified never-received purchase. It preserves
normal revision/sync triggers and requires exact pre-repair economics plus
external evidence. Actual executed identifiers, amounts and evidence remain in
the private audit record, outside the repository.

Cache build: `20261026-cash-refunds-paid-history` (staging retains its isolated
environment suffix/bindings). Both cash and accounting audit browser regressions
run in Chromium and WebKit CI.

## 23 October — shared order fees and partner cost reconciliation

`accounting-engine.js` allocates one eBay Business fixed checkout fee across
complete bundle members, with per-item category bands and penny-conserving
variable fees. Sale-cycle snapshots retain the original group for refund credits;
resales belong to their own checkout. Missing/incomplete groups keep the existing
standalone estimate. Cash events, item P&L and order totals use this same path.

Supplier stock cost is deducted when recognising sale profit, whether paid yet or
not. A legacy default canonical zero must not erase a positive supplier cost when
there is no explicit override, payment or settlement. Explicit zero agreements
and paid history retain priority. Settlement freezes the resolved amount before
marking an item paid; failed saves restore both fields. Percentage shares inherit
the account rate and
are calculated from positive pre-share margin without recursive P&L calls.
The bundle panel itemises fixed partner cost and profit-share payouts separately.

`bundles/orders.js` owns the shared-listing selector and fee allocation. Separate
listings remain the default; one multi-quantity listing accepts its actual total
including VAT/renewals, or zero if free. Each item stores its allocated incurred
cost plus `bundle_listing_fee` audit metadata in `refreshHistory`; edit/reload and
sale reversal retain those costs. This requires no database schema changes.

`tests/bundle-fees-browser.cjs` covers mobile/desktop creation, edits, reversal,
persistence, fixed-cost conflicts, account-default shares, dashboard/cash totals,
fee bands, returns and resales. It runs with the existing external-network-blocked
browser harness and in Chromium/WebKit CI. A synthetic £180 four-unit order with
£100 stock cost, £16.14 fees and £0.36 shared listing cost retains £63.50.

`scripts/repairs/shared-listing-cost.sql` is an idempotent, parameterised repair
for the verified four-unit order only. Its guards reject changed economics or
returns. Original allocation/cost values remain in audit metadata and normal
revision/sync triggers remain enabled. Deployment execution is recorded in the PR.
Cache build: `20261023-bundle-fees-partner-profit` (staging adds `-staging`).

**17 October partner outstanding UX:** partner payments now separate Sold outstanding from All stock outstanding. Sold fixed-cost items with no agreed payout remain selectable and lead to payout setup rather than a disabled row. `payment-allocations-v2.js` remains the transaction/eligibility owner and `account-ui-v4.js` owns the sold/all-stock account-position breakdown. Current item-cost/payout linking, staging binding, auth helpers and monitor runtime are preserved. Cache build: `20261017-partner-outstanding-staging`.

**15 October partner settlement parity:** fixed-cost amounts entered through legacy item controls are now recognised for advance payment from both partner-account payment surfaces. `payment-allocations-v2.js` remains the single eligibility/allocation owner; staging keeps its own Supabase binding and monitor runtime unchanged. Cache build: `20261015-partner-fixed-upfront-staging`.

**1 December camera monitors:** [Live camera integration](features/monitors/LIVE_CAMERA_ENGINE_2026-12-01.md). The existing monitor page owns saved-URL setup, portable settings and camera-starter installation. `camera-presets.mjs`, `catalog/camera-market.json` and `engine/camera-economics.mjs` own camera aliases and evidence-aware assessment; `search-link.mjs`/`recipe-source.mjs` own exact URL scope. The staging Edge Function enables these shared modules. The restart migration rebuilds stale baselines silently. No worker code is exposed in browser assets. Cache build: `20261201-camera-monitor-engine-staging`.

**8 October continuity:** [Session renewal, durable expiry and recovery](features/monitors/CONTINUITY_2026-10-08.md).
The existing session adapter/connection/automatic worker own renewal. The shared
`monitor_public_due` predicate governs cron, claims and session reads. Cache build:
`20261008-monitor-continuity-staging`.

**7 October catalogue update:** [Public sessions, current listing fields and setup](features/monitors/PUBLIC_CATALOGUE_2026-10-07.md).

Monitor setup remains owned by `src/features/monitors/page.js` and its existing
feature stylesheet. A disposed local countdown presents server cooldowns without
source requests; connection updates fence stale page status responses. See
`docs/features/monitors/SETUP_CLARITY_2026-10-07.md`.

Monitor tier recovery uses `worker/monitors/src/presets.mjs` for recovered presets
and `monitor_catalog_commit` for match-only writes plus minimal overlap IDs.
History shows the current recipe revision; the native page has no pending-results
feed. See `docs/features/monitors/TIERS_2026-10-07.md`.

PDF banner fine adjustment (v1.5.103): the shared compositor lifts the complete
shield by 0.2 mm and lowers the title/tagline by 0.2 mm from v1.5.101 positions.
The 42 mm artwork width and banner size are unchanged. Pixel-bound tests verify
both movements separately and protect the shield against clipping.

`config/assets.js` is the source of truth for build ID, execution order, on-demand modules, static assets and legacy URL mappings. `app.js` and `sw.js` consume it; `scripts/assets.cjs` reads it for checks/builds. Do not maintain a second asset list.

| Responsibility | Owner |
| --- | --- |
| First-frame shield, wordmark, appearance and sealed page | `index.html` |
| Scheduling, core preload, fail-closed environment binding | `app.js` |
| Welcome, login travel, skeleton handoff and dashboard release | `src/platform/launch.js` |
| State, auth, routing and primary views | `src/core/application.js` |
| Accounting, fee integrity and reports | `src/domain/` |
| Analytics caching and idle warming | `src/platform/performance.js` |
| Navigation and resume | `src/platform/navigation.js`, `lifecycle.js` |
| General UI visibility and motion | `src/platform/interface-motion.js` |
| Dashboard SVG geometry | `src/features/charts/polish.js` |
| Dashboard bar/forecast timings | `src/features/charts/motion.js` |
| Forecast content and loading handoff | `src/features/charts/finalize.js`, `reveal.js` |
| Sales line sequence and calendar layout | `src/features/sales/` |
| Sales history dates and responsive rows | Core `renderMonth` / sale-event renderers; `assets/styles/sales.css` |
| Partner model/presentation/settlement extensions | Ordered partner files in the manifest |
| Bundle, cashflow and document extensions | Corresponding feature directories |
| On-demand partner statements and diagnostics | Manifest `lazy` list |
| Item costs, postage policy application and item view | `src/core/application.js`; `assets/styles/item.css` |
| Sync status presentation | Core `_refreshSideNavSync`; `assets/styles/status.css`; mobile header in `index.html` |
| Responsive Tax view | `src/core/application.js` (`renderTax`), `assets/styles/tax.css` |
| Shared workspace cards, aligned collection/header controls, Stock/Sales overview hierarchy and transaction panels | `assets/styles/workspaces.css`; core renders loaded and pending layouts |
| Cashflow transaction drill-down | `src/features/cashflow/transaction-details.js`; payment details stay in `partners/transaction-breakdown-guard.js` |
| Shared mobile scale, gutters and type hierarchy | `assets/styles/responsive.css`; feature geometry remains in its existing owner |
| Route wait policy, inert placeholder structure and status | Core `_showRoutePending` / `_clearRoutePending` / `_routeSkeletonMarkup`; `assets/styles/loading.css` |
| Tax cash timing and calendar slices | `src/domain/accounting-engine.js`; report export in `report-engine.js` |
| Static cache and old-path transition | `sw.js` |

Authenticated automatic scans live in `worker/monitors/src/automatic.mjs`; `sw.js`
reports push receipt/display-request status. The monitor page owns automatic
start/pause and device diagnostics. See AUTOMATIC_2026-10-06.md in monitor docs.

Saved connection controls stay under Settings in the monitor page; Finds is the default view. Manual access-token entry is retired. `connection.mjs` owns encrypted
credential bundles and bounded renewal; service-only connection RPCs own storage,
cooldown and disconnect fencing. See the dated persistent-connection handover.

## Loading contract

The two domain entry scripts load before the core. Core fetching overlaps the welcome; evaluation waits for the shield motion. Critical presentation modules install before dashboard release. `retrade:motion-ready` marks that installation; `retrade:launch-settled` allows serial idle loading of deferred extensions. Login can pause that queue. Warm navigation does not replay the brand intro.

Classic scripts intentionally retain their existing scope and wrapper order. File names such as partner `account-ui-v3` and `account-ui-v4` identify layers that currently both contribute behaviour; they are not automatically redundant copies. Changing their order or concatenating them is unsafe without tracing the wrappers.

Diagnostics are explicitly on demand: `_loadDiagnosticFixtures('accounting')` loads four regression runners; `_loadDiagnosticFixtures('preview')` loads the sample dataset. The release-check UI and disabled-by-default developer preview entry point call these loaders. Normal user data is not replaced by sample data.

## Cache and deployment

Monitor v1.2 keeps connection controls in `src/features/monitors/page.js` and
transport in `cloud.js`, both under the existing on-demand manifest entry. The
server advertises `capabilities.sessionCheck`; an older backend never displays
token entry. `worker/monitors/src/session-check.mjs` and the private attempt RPCs
own one-request diagnostics and labelled History samples. They do not change
automatic source health, scanner baselines, notifications or account data caches.
The staging cache build is `20261006-monitor-automatic-staging`; backend deployment
status and required verification are recorded in the monitor v1.2 handover.

The worker installs a small shell and limits warming to three concurrent requests. Remaining active scripts warm after launch; Save-Data skips optional warming. Export engines, diagnostic datasets and device-specific launch images cache only on use. Whitelisted scope-relative paths exclude APIs and business data. One preceding cache generation supports already-open tabs; legacy URL aliases allow the folder migration. Unknown routes bypass the static cache.

`npm run build` exports only public runtime assets. Staging's Pages workflow uses this export. Production currently uses its existing branch-based Pages deployment; historical archives remain in the repository and may be directly addressable, though the app never loads them. Changing production hosting source requires a separate hosting configuration change.

## Repository boundaries and future extraction

Small fixes go through the live repository's PR/CI flow. New features begin on staging. Staging retains its own CNAME, public Supabase binding and test-login helper. Its loader fails closed if the binding is unavailable. Gesture G1 is disabled under `experiments/gestures/` and preserved on `archive/gestures-g1-20260922` in the staging repository.

The core is still around 1.6 MB uncompressed. Next extractions should give one feature explicit inputs and regression coverage at a time. Accounting/persistence rewrites, wholesale partner-wrapper consolidation and a framework migration are not part of this cleanup. The local maintainer checkout is `C:\RETRADE-UK\RETRADE`.

## Release v1.5.70 — sync and interaction reconciliation (24 September)

Startup HTML uses the manifest build ID for every local script/style. The worker
honours explicit generation requests: an old tab receives its exact cached
asset when available, otherwise a revalidated network request, never a silent
substitution from the active cache. Business data and API responses remain outside
this cache. `check-assets.cjs` rejects startup version drift.

`navigation.js` owns the chrome layer order (navigation 350, FAB 360, search 370,
forms 400+). The mobile FAB has a stable, untransformed anchor. Closed options,
sheets and panels are inert; notifications cannot intercept taps. The core owns
dial dismissal and accessibility state. Core navigation alone owns FAB visibility; interface motion does not maintain a second visibility state.

The item revision guard records conflicts but leaves user feedback to the existing
bounded recovery/persistence owner. Successful reconciliation no longer displays
a premature reload error. Compare-and-swap protection, unresolved outbox retention
and cloud deletion protection remain enabled. No accounting rules or database
schema are changed by this shared release.

Validation: `npm run check`, `npm test`, `npm run build`, and the production
checkout's `node scripts/compare-staging.cjs ../staging`. The comparison strips only
the declared staging monitor hooks and rejects any other shared-runtime drift.
Browser tests use isolated data, actual pointer actions and mobile/desktop layouts;
they do not prove physical iOS/Android frame pacing or live account synchronization.

## Release v1.5.76 — stable partner rendering and shorter Tax workspace

Partner presentation remains in the existing ordered modules. `page-unified-v1503.js`
finishes registered presentation callbacks synchronously after the account renderer,
before the first paint. The list renderer calls `__rtPartnersListPolish` directly;
the compact list no longer observes and rewrites its own mutations. Payment allocation
renders with the account and starts collapsed, preserving the user's later choice.
Unsettled stock without a payable amount remains visible with a reason and item link;
only known unpaid liabilities can enter a payment.

Core sync status reconciles against the writer on resume and while saving. After
15 seconds it shows static pending status, retaining the writer and durable queue.
Tax uses session-only Overview, Filing guide and Monthly sections; calculations and
export totals are unchanged. Sales normalises retired date-listed route state to
sale-date sorting so day headings remain available.

Regression coverage includes initial partner frames, unsold payment eligibility,
Tax view controls and accounting totals, legacy Sales sorting and bounded sync motion.


### Audit v1.2 completion

- The final v1.1 draft was recovered from its uncommitted checkout and validated
  against production `67b8f72`; it was not an already deployed release.
- Early route rendering waits for ordered deferred modules. Queued renderers are
  resolved at execution time; cancelled routes cannot reappear after loading.
- Obsolete partner transition shells and navigation wrappers are removed. Partner
  presentation finalizers and settlement export controls finish synchronously.
  Account identity uses the stable account ID, not a display-name match.
- Core owns the FAB on every authenticated route. Routes without a specific
  creation action use the normal quick-add menu. Navigation remains fixed while
  scrolling; dialogs retain the existing higher layer order.
- The route progress line is removed. Slow sync becomes a stationary pending
  state after 15 seconds; completed sync clears the mobile indicator. Writer,
  durable outbox and conflict handling remain authoritative and unchanged.
- Pending Sales, Tax and Cashflow surfaces use their current responsive layout
  classes. Yearly Sales uses the same chart markup and dimensions as the loaded
  view. Warm pages retain their contents rather than flashing a skeleton.
- Tax has Overview / Filing guide / Monthly sections. Tax settings, reconciliation
  and payment detail are collapsible. Other income remains visible in the tax KPI.
- Partner unsettled stock exposes unsold fixed-cost items for advance payment and
  shows percentage-only items with an explanation rather than silently omitting
  them. Own-stock source-date expenses and partner transaction-date expenses are
  covered separately; paying early does not record a sale or create a second cost.
- `tests/ui-regressions-browser.cjs` covers slow module loading, cancelled routes,
  current loading layouts, every main route's navigation/FAB and sync completion.
  Partner tests additionally cover first-frame stability, advance-payment cash/tax
  timing, sale-after-payment deduplication and account/item context isolation.

No database migration or production-data edits. Gestures and monitoring remain
outside the production manifest. This release targets the live repository only.

### v1.5.77 — mixed partner payment selection

`payment-allocations-v2.js` allows eligible upfront fixed costs and sold-item
profit shares in one payment. Candidate eligibility and each allocation's legacy
accounting kind remain authoritative. Mixed payments have no transaction-level
profit/share subtotal: unsold asking prices must never become realised profit.
Sold profit-share-only payments retain their existing share summary.
`partner-upfront-browser.cjs` reproduces the blocked four-by-£39 selection on
mobile and desktop, checking payment-date expenses, individual allocations,
unchanged sale states, cashflow and deduction after a subsequent sale.

### v1.5.78 — disclosure scroll and recovery presentation audit

Core is the sole owner of fiscal-year disclosure defaults and state. Year grids
remain mounted while closed, so the first expansion never rebuilds the chart or
entire Sales page. FY headers support keyboard activation and `aria-expanded`.
The core month badge is the only NOW label; calendar CSS no longer adds a second.
`navigation.js` disables document scroll anchoring at the root as well as the
page: content outside a page must not move the viewport during a disclosure.
Explicit route/back scroll restoration and normal end-of-document clamping remain.

Successful stale-device quarantine remains logged and recoverable but no longer
raises a repeated warning toast. Storage failures still retain pending work and
set a visible sync error. Revision checks, cloud precedence and quarantine data
are unchanged; there are no database changes.

`scroll-browser.cjs` checks repeated pointer/touch disclosure actions, DOM identity,
hit targets and scroll offsets across mobile, desktop and reduced-motion layouts.
Coverage includes fiscal years, Stock groups, partner groups/unsettled items, item
details and native disclosures in Tax, Cashflow and the other main routes. A
shorter document may naturally clamp its bottom scroll limit; that is not a reset.
Physical iPhone Safari frame pacing is not established by these Chromium tests.

### v1.5.79 — mobile scale and item profit presentation

`responsive.css` gives every mobile page consistent gutters, headings, buttons,
metric sizes and card spacing. Long Dashboard/Sourcing headings and partner
action bars can wrap. Editable fields retain 16px text to prevent iOS focus zoom.
Item receipts constrain their platform selector to the card and use lighter,
aligned money controls. Navigation positioning, layer order and disclosure
scroll behaviour stay with their existing owners.

The item receipt displays its canonical net plus partner deduction as the total
before partner, followed by the deduction and retained profit. A matching agreed
percentage is shown when applicable; otherwise a positive total shows the
effective share. Fixed payouts have their own label, and zero/loss totals do not
show a percentage. Expected stock profit remains explicitly labelled expected;
subsequent sale cards identify the sale cycle. No accounting or persistence rules
change. Item browser coverage verifies the bridge and narrow selector containment.


### v1.5.80 — shared workspace presentation and cashflow details

Stock and monthly Sales use a primary metric with aligned supporting cards,
sharing the Dashboard/Cashflow surface, spacing and typography. Their loading
markup uses the same layout classes. `workspaces.css` also aligns cards and rows
across Sales calendar, Costs, Sourcing, Partners, Tax and the remaining pages;
mobile input sizing and navigation layers retain their existing owners.

Every cashflow row opens a source-backed detail panel, including results after
search/filter updates. Manual entries and expenses lead to their existing editors;
item, sale and return movements link to the item; trip costs link to the trip.
The enhanced ledger is rebuilt after local filter results without replacing the
search input. Filtered results include the complete matching history, while the
initial ledger keeps its existing recent/history paging. No cash calculations or
export totals change.

Partner payments show their date, note, individual item allocations, any non-cash
credits and the actual cash amount. Item links preserve the Cashflow return route.
The existing settlement detail owner permits date/note amendments and exposes the
existing paid/reverse actions and partner account. Metadata edits preserve all
amounts, allocation snapshots and paid-at timestamps; the deterministic audit row
is updated once, and the active page refreshes after source edits or reversal.
Opening details performs no writes. Missing item records remain visible by their
allocation name, with no invented link. No database migration is required.

`cashflow-browser.cjs` uses synthetic mobile/desktop data to exercise the four-by-£39
payment, source links, metadata/manual/expense edits, search, account credits and
reversal, including unchanged allocation totals and cash-event deduplication.

### v1.5.81 — compact workspace headers and useful sourcing history

`workspaces.css` owns compact Sales/Stock metric surfaces and collection toolbars,
plus adaptive Sourcing rows. Core renders those structures and their pending
summaries synchronously. `tax.css` owns the paired year caption/selector.
The Accounts title is emitted by its existing operations renderer.

Sourcing history no longer regroups sorted runs into month disclosures. Core
sorts the complete history, caches per-render run metrics, and applies search
without replacing its input. The existing saved sort preference now consistently
uses `window._RUNS_SORT`; no business data is written by these controls.
`tests/workspace-browser.cjs` covers ranking, searching, drill-down and compact
header geometry. See `docs/audits/WORKSPACE_UX_2026-09-26.md` for research and scope.

### v1.5.83 — loading layout and Sales endpoint audit

Route placeholders wait 300 ms, reuse current workspace classes, and cancel on
completion/navigation. Warm content stays mounted. Boot still uses its real
Dashboard tree but no longer has a fixed minimum loading hold. A shared live
status sits outside busy pages; decorative shells are inert. The old competing
Sales loading CSS is retired. Current-month emphasis and refund endpoint timing
remain owned by the calendar and chart-sequence modules. See
`docs/audits/LOADING_UX_2026-09-26.md` for policy, research and verification limits.

### v1.5.84 — desktop Tax and Reports & Data cleanup

Tax overview uses a desktop comparison panel beside the three existing detail
sections; mobile keeps its established reading order. Monthly fills the available
width. Calculations, filing values and export logic are unchanged.

Core `_dataWorkspaceMarkup` owns both Reports & Data and its inert placeholder.
`workspaces.css` owns responsive report/backup cards. Duplicate spreadsheet menus
and the second reporting-readiness action are removed. Full JSON backup/restore,
item spreadsheet import/export, report formats and Activity remain available.
Checks and recovery are collapsed; return/resale scanning and device diagnostics
run only when requested. Existing sync, restore and destructive-action guards
remain authoritative. Recently deleted items remain visible for session recovery.

### v1.5.85 — compact sync and atomic Sales entry

Core `_refreshSideNavSync` presents the writer/outbox state in one shared design;
`status.css` owns all responsive indicators and the on-demand details panel.
The desktop indicator shares the account row. A single live region announces
meaningful transitions; fast saves stay quiet and long saves stop rotating.

Core `_prepareSalesEntry` owns default Monthly routing before activation/loading.
`performance.js` no longer toggles Sales navigation. `sales/defaults.js` is now an
inert lazy compatibility asset for old URLs. `_showRoutePending` removes stale
Sales subviews/months before paint and retains matching warm content. See
`docs/audits/SYNC_AND_SALES_ENTRY.md` for rationale and regression coverage.

Desktop Sales uses the global page width. `workspaces.css` owns collection search sizing and shared 44px control geometry, including pending markup. Sales chart cards stretch together; `renderMonthlyProfitabilityChart` populates the breakdown before measuring the SVG so labels retain their intended scale.

Sales navigation enters the current month from another page and toggles Monthly/Performance on repeated navigation clicks. Stock age filtering uses its existing dropdown at all widths. The four overview KPIs share real/pending card geometry. Desktop Tax expands working disclosures via `_syncTaxDesktopDetails`, restoring mobile disclosure state across the breakpoint. `interface-motion.js` exposes `_animateWorkspaceChange` for completed navigation and explicit filter changes; opacity-only, cancelable and reduced-motion aware, without background-render observers.


### v1.5.88 — desktop Tax workspace redesign

The Tax Overview now uses a desktop-specific three-lane workspace: profit
reconciliation and income/deductions share the primary canvas, while tax
settings/estimate and stock/partner payment timing form a narrower right rail.
Desktop density is tightened in the KPI, toolbar, card and reconciliation rhythm
without changing calculations, exports or filing values.

Mobile and tablet keep the established reading order and disclosure behaviour.
`_syncTaxDesktopDetails` now moves only payment detail into the desktop rail and
restores it before Monthly below the desktop breakpoint. The Tax route skeleton
uses the same structure to avoid layout shifts. `tests/data-browser.cjs` covers
desktop lane geometry, visible disclosures, mobile/tablet ordering and full-width
Monthly. Research and rationale are recorded in
`docs/audits/TAX_DESKTOP_UX_2026-09-26.md`.

### v1.5.89 — approved desktop Tax statement

The desktop Tax Overview now places Income & deductions first in a wide column,
with the Sales-to-Tax adjustments underneath and a narrower estimate/payment rail.
Four desktop KPIs show income, expenses, business profit and estimated tax/NI.
The full-width download action follows the content in visual and DOM order.

`renderTax` derives both responsive presentations from the existing calculation
results. `_syncTaxDesktopDetails` owns reversible ordering and the compact desktop
settings editor; the same input nodes return to their established tablet/mobile
position. Editor state survives re-renders and breakpoint changes. Nested
native change events during an other-income edit do not trigger a second
save/render. No domain calculations, filing mappings or exports change.

The desktop skeleton follows the statement/rail structure. Mobile/tablet retain
the original three KPIs, comparison, disclosures and settings presentation.
See `docs/audits/TAX_DESKTOP_UX_2026-09-26.md` for the approved design rationale.

### v1.5.91 — account workspace and consistent list controls

`partners/operations-dashboard.js` owns prepared account directory rows and local
search/filter/sort; legacy compact/sort decorators skip its marked output.
`partners/page-unified-v1503.js` groups existing item/payment nodes into responsive
workspace sections after the account finalizers. `workspaces.css` owns directory
and detail geometry. Idempotent summary text updates stop observer churn.

Core sync presentation retains one timer across unconfirmed retries and reconciles
on page resume; status animation is also bounded in CSS. Tax overview shows box
references and its filing guide combines recorded costs by selected SA103 form.
No loading order, persistence or calculation owner changes. See
`docs/audits/ACCOUNTS_WORKSPACE_2026-09-27.md` and the synthetic account browser tests.

### v1.5.92 — useful account KPI and selection parity

The account directory sums the existing `forecastYourShare` statistic for its
Potential profit card; estimates remain after partner shares, including losses,
and do not become realised income. Search/filter counts appear only for an active
query/filter. The pending layout follows the same KPI labels and omits the caption.

Trips & Expenses uses the Stock selection pattern: tri-state select-all/count,
contextual Delete action and right-aligned Done. Core `_syncFabVisibility` hides
and makes creation controls inert during Stock/Expenses selection and restores
them on exit, successful deletion or navigation. No persistence, tax, fee or
settlement calculation changes. Synthetic tests cover the KPI source, caption
visibility, selection states, deletion guards and FAB lifecycle.

### v1.5.93 — Sales selection and staging refresh

Sales uses the same core FAB visibility rule as Stock and Expenses: selection
makes creation controls hidden/inert, and Done or navigation restores them.
`renderMonth` reconciles this state on each render, including bulk-action exits.
Sales browser coverage checks empty/populated selection and exit at four widths.
This release also refreshes staging's shared app while preserving its isolated
binding, monitor runtime/worker and parked gesture experiments.

## Staging monitor ownership

Monitor takeover: `experiments/monitors/` contains recovered, audited reference
sources only and is excluded from the allowlist and `_site/`. The repaired offline
engine belongs to `worker/monitors/`, also excluded from public assets. There is
no active monitor UI or deployed service yet. See
`docs/features/monitors/IMPLEMENTATION_PLAN.md` for UI/worker/schema boundaries
and activation gates, and the worker README for the current tested contract.

## Monitor preview runtime

Monitors now mounts on demand from `src/features/monitors/cloud.js` and `page.js`, registered in the manifest lazy list. The core owns only navigation, load and disposal hooks. `assets/styles/monitors.css` is scoped to this page. `supabase/functions/monitor-service/` deploys the original `worker/monitors/src/` engine, with no public worker assets. Push uses the existing service worker. The source is blocked after a staging-host 403; example cards are never saved or notified. See `docs/features/monitors/MVP_RUNBOOK.md`.

## Purchase groups (staging)

`src/features/purchases/groups.js` owns creation, linking and group details.
Stock Add exposes a multi-item purchase; Stock selection links existing own-stock
items with the same source date. The item page links back to its purchase.
The nullable `items.purchase_group_id` / `purchase_group_name` columns use the
existing item revision guard, outbox, JSON backup and RLS. Missing purchase columns
must fail rather than silently drop links. Apply the purchase-groups migration
before deploying this build. No production data migration is included.

Each item retains its allocated cost and independent lifecycle. New-purchase
allocation validates integer pennies and must sum exactly to the entered total.
There is no duplicated payment record. The accounting engine combines existing
stock acquisition outflows by purchase identity AND date; cash amounts and tax
calculations are unchanged. Group total follows current item allocations. Unlinking
changes presentation only. Partner purchases remain in their settlement workflow.
Tests cover rounding, mismatches, serialization, cash aggregation, independent sale
profit and linking; multi-device delivery still uses the existing per-item writer,
so a group can temporarily appear incomplete while its member writes are pending.

Staging migration applied and nullable columns/RLS verified on 28 September 2026.
Existing Split into units now retains one purchase identity; Duplicate deliberately
starts a separate purchase. Security advisors reported existing auth/monitor
findings; this migration changes no policies, grants or functions.

Initial validation: purchase creation/linking/unlinking/split tests passed on mobile and
desktop, including legacy source-date preservation and cloud row round-trips.
`npm run check` and `npm run build` passed. The full browser command reached an
existing Sales date-label assertion on the locally available Chromium 138:
`Tue, 22 Sept` versus a literal `Tue 22 Sep`. The same failure was reproduced on
unchanged staging `416c33c`; do not treat it as a purchase regression or alter
sales behaviour for this feature. Tax, item costs and partner/cashflow checks pass.

Initial publishing was held for explicit approval. The user authorized staging
deployment on 29 September 2026, including all fixes currently on live. The
nullable staging schema additions are already applied; production schema is unchanged.
The remainder of the browser suite was then run separately and passed, including
navigation, scrolling, workspace layouts, loading, backups/imports, sync and monitor
database/browser isolation. The only local suite failure is the baseline Sales
locale assertion described above. Purchase-specific tests were rerun after the
legacy split-date fix and passed on both viewports. See the combined-release
validation below for the subsequent complete passing run.

### Shared PDF banner alignment — 29 September

Export banners use the approved 42 mm sign artwork with the complete shield
centred beside the title/tagline. All six existing shared PDF exports and their
continuation pages use this compositor. Optional artwork is build-allowlisted and
cached on use only. Staging retains its existing export features, monitor hooks
and isolated binding. Cache: 20260929-v15100-staging.

### PDF banner optical adjustment — v1.5.101

The title and tagline move down together by 0.41 mm from geometric centring.
The shield, artwork scale and banner dimensions remain unchanged. Shared by
all existing PDF outputs and continuation pages. Cache: 20260929-v15101.


### Staging monitor continuation — 29 September

`src/features/monitors/page.js` owns builder, gallery, source status and sample
comparison export. `worker/monitors/src/feed.mjs` assembles the comparator from an
owner-checked database snapshot; it does not confuse the visible page with complete
identity history. `monitor-service` owns status polling and explicit operator
source checks, both authenticated. The new append-only monitor migration owns
pending confirmation, skipped-lease recovery and expired push attempts. The source
remains blocked by HTTP 403. See `docs/features/monitors/AUDIT_2026-09-29.md`.

### Combined staging release — purchases and live parity

Baseline: staging `8f429b6` plus shared live changes through `6074206` (v1.5.101).
Includes Stock default filters/inventory KPIs, mobile Sourcing layout, Tax box
labels and PDF/CSV/Excel Tax export, plus the seven-format PDF banner audit.
Purchase grouping and all monitor hooks, worker code, styles, staging binding and
parked gesture experiments are preserved. Cache: 20260929-v15102-purchases-staging.

`src/platform/local-recovery.js` loads before core and archives only this user's
timestamped quarantine snapshots to IndexedDB after quota errors. Original bytes
are removed only after a strict transaction commits and an exact-value recheck.
Pending outbox records, authentication and preferences are not cleared. The
user-scoped in-memory safety net retains failed writes and retries latest intent;
it never reports volatile-only changes as saved. Reports & Data can download the
archive for manual review; it is not automatically replayed over cloud records.
Blocked storage retains a clear warning to keep the app open and export a backup.
No new schema changes for this repair. Local-saving tests exercise desktop/mobile
quota recovery, denied storage, account isolation, concurrent edits and reload.

Release validation: the full `npm test`, `npm run check` and `npm run build` pass
on the combined tree, including Sales, Tax downloads, sync/recovery, purchases
and monitor database/browser checks. A separate mobile UI check downloaded the
recovery archive and verified its exact preserved bytes. Staging purchase columns
and item RLS were rechecked read-only. Shared tooling also includes live's path
separator and line-ending normalization fixes. Protected PR: RETRADE-STAGING #16.

### Purchase transaction item drill-down

`cashflow/transaction-details.js` renders each grouped acquisition movement's
own `itemIds`, with item title, stock reference/state and allocated cost. Each
row opens the current item record directly with Cashflow as its return route.
The wider purchase remains available separately; items paid on another date are
not mixed into this payment. Missing records are non-clickable; clicks re-resolve
the current record. No ledger, totals, persistence or schema changes.
Desktop/mobile purchase tests cover both direct links, unchanged records, narrow
layout and date-specific membership. Cache: 20260929-v15103-purchase-items-staging.

### Purchase return context

Item navigation accepts a one-shot source renderer, cleared on each new item
entry and consumed on Back. Cashflow re-resolves the transaction so costs and
members are current. Purchase details pass their parent renderer through panel
metadata; Close, Escape, overlay and swipe dismissal return one level. Explicit
item transitions suppress that dismissal callback. No HTML snapshots or data
writes are used. Sourced-item purchase links follow Back instead of preceding it.
Cache: 20260929-v15104-purchase-back-staging.

Sourced-item Back and purchase link now share a non-wrapping flex row owned by
`workspaces.css`. Back retains its full hit target; the purchase name truncates
visually while its full label remains accessible and in purchase details.
Cache: 20260929-v15105-purchase-row-staging.

### Monitor inbox — 5 October

`src/features/monitors/page.js` owns Finds / Monitors / Alerts navigation, history
filters, saved/read actions and device verification. `monitor-service` owns their
authenticated endpoints; `monitor_history_inbox` adds service-role-only invoker
RPCs and owner-readable disposition storage. `sw.js` validates listing IDs before
opening Vinted on an alert click. No provider URLs or credentials enter the client.
The existing comparator remains separate from all-history browsing. Source remains
blocked. See `docs/features/monitors/INBOX_UX_2026-10-05.md`.

Monitor trial build `20261007-monitor-trial-staging`: presets.mjs owns the four
research-based tiers; match.mjs owns model/kit ceilings and exclusive bundle rules.
Private connection trial timestamps fence claims and late commits. See
`docs/features/monitors/TRIAL_2026-10-07.md` for limits and deployment verification.

Monitor connection build `20261007-monitor-connection-staging`: `connection.mjs` owns the shared manual/worker session manager. The private search-health columns and generation-fenced saved-session RPC own readiness independently of token renewal. See `docs/features/monitors/CONNECTION_HEALTH_2026-10-07.md`.


## Dashboard headroom refinement — 13 October 2026

`src/features/charts/polish.js` remains the sole dashboard geometry owner.
Add 5% above the largest positive plotted value before rounding. Prefer the
existing round-money increment, refining it when it would exceed 10% total
headroom (minimum increment: one penny). Grid spacing cannot inflate this
ceiling. Zero baselines, negative bounds, refunds and FY forecasts remain.
Refined ceilings retain accurate labels; accounting inputs are not changed.
Examples: GBP 1,900 -> 2,000; GBP 1,950 -> 2,100; GBP 2,000 -> 2,100.

Existing cache/version behaviour is unchanged. Rotate the manifest and all
HTML asset tags together to `20261013-chart-headroom` (staging: `-staging`).
Scale tests cover 1,104 cases; browser tests measure the visible gap on mobile
and desktop, as well as sparse forecasts and redraws. All data is synthetic.
Design reference: https://www.chartjs.org/docs/latest/axes/cartesian/linear.html#grace
The 5% target and 10% rounding cap are RETRADE presentation choices; no new
chart dependency is introduced.


## Stock selection and Performance reconciliation — 13 October 2026

The chart geometry owner (`src/features/charts/polish.js`) keeps 5% positive
headroom with bounded money rounding, now refining through 5/10 increments.
Only a regular grid is labelled: no extra irregular terminal tick. A £70 peak
uses a £75 ceiling with £0/£25/£50/£75 ticks. Plot bounds and labelled ticks are
separate; a large sale cannot force a jump to the next coarse grid interval.

Core remains the owner of duplicate creation, withdrawal, and Stock selection.
Unlisted duplicates retain their state and no listing date/fee. A copy gets a
new identity and independent part IDs, clears completed-sale/settlement data,
and chooses a numbered name across all month buckets using persisted titles.
Staging's separate purchase-group resets and Link purchase action remain.

Stock reserves all bulk actions and its zero-selection totals from entry.
Eligibility only enables/disables controls. Checkbox changes update existing
rows instead of replacing the list. Bulk withdrawal shares the single-item
reset, confirms scope, rechecks live eligibility/lot membership after confirmation,
and uses the existing durable save path. It does not end marketplace listings.

Performance's monthly cards, monthly chart and drill-down share dated components
from the existing canonical FY summary, including the FY's motor-cost exclusion
and removed-stock/write-off costs. Cost-only and return-only months remain visible.
The FY headline is not replaced with the former incomplete monthly sum.
No tax/accounting-engine rules, boundaries, database schema or user data changed.

Verification: tests/stock-performance.cjs, tests/stock-performance-browser.cjs
and the chart scale/browser suites. All records are synthetic. New static
generation: 20261013-stock-performance-polish (staging adds -staging).

## Credential forms and Stock control formatting — 14 October 2026

Core owns auth-screen switching and completion. Sign-in has its own POST form,
submit button, stable username/password names and explicit username/current-password
hints. Signup/recovery retain new-password hints. Hidden auth steps are inert and
disabled. Successful authentication removes all credential forms from the document
without rewriting submitted input types or values; only pristine HTML is retained
for later sign-out. Passwords are never stored by the app. Session persistence and
Supabase verification remain with the existing auth owner.

Fake credential fields are removed. The workspace guard excludes the whole auth
overlay, runs immediately even after a deferred load, and treats newly inserted
form controls as ordinary data across routes and lazy panels. Searches use search
input types. Browser password managers ultimately control save/autofill prompts;
synthetic Chromium/WebKit tests verify form semantics and isolation, not iCloud
Keychain UI or physical iPhone behaviour.

Stock retains the native Platform picker with a storefront icon, centred text and
symmetric padding. Button geometry and eligibility are unchanged. Regression checks
cover 320/390/1440px controls. Cache: 20261014-login-autofill-stock-format
(staging adds -staging).

References: Apple enabling-password-autofill-on-an-html-input-element and
https://web.dev/articles/sign-in-form-best-practices (form submission and removal).


## Stock Platform arrow — 14 October 2026

`workspaces.css` explicitly renders the native Platform picker's background
caret once at 12px, vertically centred 10px from the right edge. This overrides
the toolbar background shorthand that reset the original no-repeat setting.
The centred label, storefront icon and native selection behaviour are retained.
Cache generation: `20261014-platform-arrow` (staging adds `-staging`).

### 14 October 2026 — contained dashboard forecast readout

Dashboard polish passes the existing numeric forecast into the core scrubber.
Its one HTML tooltip shows actuals and month-end projections together and stays
inside the SVG's visible bounds, accounting for card padding and the legend.
Finalize removes the obsolete SVG forecast label; no second dashboard hover
listener or native title competes with the readout. Dashed bars, run-rate maths,
refunds and tap-to-open behaviour retain their existing owners.
The forecast-readout asset generation refreshes cached clients.

### 14 October 2026 — compact Stock / Sales selection workflow

Core owns the shared one-row selection toolbar, capability checks and batch
commands; workspaces.css owns its responsive action menu. Stock exposes Mark
sold / Unlist, with Platform, Bundle sale, Create Job Lot, Link purchase and
Duplicate to stock under More. Sales exposes Undo sales / Duplicate to stock.
Unlisted and Returned queues instead expose Duplicate / Create Job Lot.
Mobile uses selected count / Actions / Done. Menus open above or below the
toolbar to fit the viewport; long menus scroll internally on short screens. Actions reserve space immediately;
row selection updates in place and Select all follows the actual filtered rows.
Destructive deletion and disposal stay on individual item pages.

Sales selection keys identify sale/return events, including distinct cycles for
the same item. The bundle renderers expose their IDs for in-place selection.
Bulk undo only reverses the selected latest completed standalone sale, retaining
costs, earlier return history and incurred relist fees. Refunds, grouped orders,
archived/returned items and partner allocations require individual review.
Confirmation rechecks the exact records; a changed record cancels the batch.
Each successful batch uses the existing durable save owner once.

Duplication shares the existing record builder. Batch copies are new Unlisted
stock sourced today, with new item/part IDs and sequential names. Costs/photos/
partner terms are retained; sale/return history, payments, old purchase/group/run
links and cloud revision markers are cleared. Source records are untouched.
No schema or accounting-engine changes. The bulk-selection cache generation
refreshes both environments (staging retains its isolated binding).

Synthetic Chromium/WebKit coverage exercises six widths, single-row controls,
exact visible selection, independent sale cycles, batch cancellation, mixed
eligibility, resale reversal, duplicate isolation, and keyboard menu dismissal.

### 14 October 2026 — Platform menu alignment

The native Platform picker in the bulk action menu uses the same left inset
as the other action icons and labels. Its single caret stays at the right edge.
The existing picker behaviour is unchanged. Static cache generation:
`20261014-platform-menu-alignment` (staging adds `-staging`).


### 16 October 2026 — bulk listing review (staging only)

Core owns the List items action, per-item review and existing sourced → listed
transition. Unlisted exposes List items / Duplicate; All stock has List items in
More. Return-history and grouped items require their existing individual flows.
The review validates every included item before mutation, rechecks current records
and Job Lot membership, then saves the batch once through the existing durable
writer. It retains acquisition, parts, identity, purchase/run links and partner
terms/payments. Cloud delivery remains per item, not a new server transaction.

Category/location are required in quick-add and purchase creation; same-session
quick-add retains both for the next item. Legacy stock can complete missing data
in the listing review. Price and promotion remain per item, with optional shared
platform/promotion controls. Delivery uses the existing rate helpers and listing
fee stamp. No marketplace adverts are published. Workspaces CSS owns the review
layout; no schema, auth, monitoring or live-environment changes.

Generation: `20261016-bulk-list-stock-staging`. Synthetic coverage is in
`tests/bulk-list-browser.cjs` and purchase tests; CI runs Chromium and WebKit.

### 16 October 2026 — populated staging test access

Staging auth now loads with critical startup assets so the signed-out entry is
available before deferred features. Its overlay observer reinstalls the entry
when core restores credential forms after sign-out. The existing normal auth
handoff remains authoritative. Short auth cards scroll internally.

New anonymous test accounts receive the rolling synthetic database fixture;
existing accounts retain their data. See [test account handover](STAGING_TEST_ACCOUNT.md)
for the staging-only migration, counts, access and verification. No production
binding, auth provider settings, RLS policies or core accounting changes.
Cache generation: `20261016-populated-test-account-staging`.

### 16 October 2026 — yearly Sales forecast readout

The shared core scrubber now presents actual-to-date and month-end forecast
together for Sales, using the same contained card as Home. Sales retains its
projected endpoint geometry and existing forecast model; achieved values and
refunds remain separate from projections. The likely revenue range is inside
the card. Chart finalization and Sales sequencing no longer install competing
forecast bubbles or native hover titles. Dashes, endpoint timing and touch
scrubbing keep their existing owners. No accounting or persistence changes.
Cache generation: `20261016-sales-forecast-readout` (staging adds `-staging`).

### 16 October 2026 — one fixed account cost / payout

The accounting engine resolves the canonical fixed agreement before calculating
acquisition cost. Supplier arrangements deduct it as acquisition; legacy partner
arrangements deduct it as their existing partner payout. A mirrored costPrice is
never a second expense. Legacy settlement kinds and payment history stay intact;
percentage agreements retain their genuine upfront cost and profit share. Existing
fixed records benefit on read, without a bulk data rewrite or migration.

Core owns the shared fixed-amount writer and the single amount in the item cost
form. Add-stock/list inputs synchronise cost and payout in item-adjustments.js;
arrangements-v2.js uses the same writer for individual and bulk account terms.
General item edits preserve existing account terms/payment status when the owner
has not changed. Stock forecasts, sale/return breakdowns, cash and tax calculations
use the same deduplication. Payment allocations remain authoritative for cash.

The account-cost-payout browser regression uses isolated synthetic records across
mobile/desktop and Chromium/WebKit: existing duplicate values, zero, field sync,
edit/reload, advance payment, later sale, return/resale, historical profit shares,
hybrid percentage arrangements and narrow layouts. Static generation:
`20261016-account-cost-payout` (staging adds `-staging`).


### 16 October 2026 — editable item terms

Core's item cost form now exposes a per-item agreement selector for every account
item, independent of its account default. Fixed cost and the terms amount are both
editable and synchronise immediately. Profit share shows a read-only £0 item cost;
saving explicitly sets the item to consignment mechanics and persists its override
and percentage. Merely viewing historical hybrid items does not migrate data.

Terms remain editable after payment; account ownership stays protected. Existing
transaction allocations and dates are unchanged. Allocated payments determine the
remaining liability after a terms edit, and cash-basis tax uses the recorded
allocation kind even if the item's agreement changes. No schema migration.

The account-cost-payout and item browser tests cover both edit directions, model
switches, persistence, independent item/account defaults, payment preservation,
outstanding balances and small-screen controls. Generation:
`20261016-item-terms-linked-cost` (staging adds `-staging`).


### 16 October 2026 — fourteen-day dashboard

Home offers Last 14 days between the 7- and 30-day options. Core aggregates one
bucket per calendar day, including today and zero-sales days. Headline metrics,
drill-down labels and comparison deltas use the same range. Prior rolling windows
now end immediately before the selected range, correcting the skipped boundary day.

Chart polish owns the 14-day geometry: proportional inset profit bars, a 38px
maximum revenue width, evenly spaced visible date labels including both endpoints,
and a full hit column for every date. Narrow layouts reduce labels, not data.
Daily views remain actual-only; refunds keep their existing separate presentation.
Performance warming includes 14 days. No data or schema migration.

The isolated fortnight regression runs in Chromium and WebKit at 320, 390, 768
and 1440px, checking boundaries, totals, blank days, losses, bar gaps, label bounds,
selection persistence, hover, drill-downs and switching between daily periods.
Cache generation: `20261016-dashboard-14-days` (staging adds `-staging`).

### Job lot listing controls (2026-11-23)

Core owns job lot category, promotion, linked/fixed asking prices and withdrawal. Linked prices retain a saved adjustment to member asking prices; hydration initializes legacy lots without changing their saved price, and the existing save owner synchronizes later member changes. Withdraw keeps a lot together in Unlisted; only unlisted lots can split, preserving purchase links and sale/return snapshots.

The accounting engine reads the sale-specific category from persisted refresh history (joblot_listing), leaving child categories intact. One job lot uses one set of eBay category bands and one promotion total, allocated in pennies. Ordinary multi-listing bundles retain their existing rules. The additive job_lots migration supplies the listing settings. tests/joblot-browser.cjs covers desktop and narrow mobile flows in Chromium and WebKit. The asset version invalidates cached scripts; script ownership and load order are unchanged.

## Stock type

- `src/domain/accounting-engine.js` resolves the saved funding decision and filters personal items before computing business figures. See [Stock type and cashflow](CASHFLOW_FUNDING.md).
- `src/core/application.js` handles Quick Add, edits, persistence and workbook import. The item, stock and sales views keep personal records accessible. The report engine owns the stock workbook writers.
- `tests/cash-refunds-history-browser.cjs` exercises private sales, returns and the UK date boundary with synthetic data. Keep asset and service worker versions aligned when shipping these changes.
