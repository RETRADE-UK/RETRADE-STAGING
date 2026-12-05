# Quick and detailed listing filters — 5 December 2026

The feed is producing useful listings, but browsing a mixed batch required
scrolling through every card. This release adds fast controls to the existing
Finds view in shared staging test accounts and registered personal monitors.

## User controls

- A visible model/title/listing-ID search on desktop and phones. This retains
  the existing literal server search across retained history.
- A Brand dropdown using recognized model metadata first, then the supplied
  listing brand. Options cover loaded rows and retain the current choice when
  a later page does not contain that brand. No brand is guessed from a title.
- Quick asking-price bands: Any price, up to £100, £100.01–£200,
  £200.01–£350, and over £350. Adjacent bands have no gaps or overlaps.
- More filters: exact minimum/maximum asking prices, reported condition,
  discovery in the last hour/24 hours/3 days/7 days, and newest/oldest/price
  ordering. Apply filters validates the whole form before changing results.
- An applied-filter summary and Clear filters, which also resets the current
  text query and personal unread/saved selection. It never changes saved
  monitor recipes, alert choices or collection state.

Prices are asking prices in pounds. Buyer fees, delivery, resale value and
profit are not filter inputs. Reported condition is seller/catalogue metadata,
not a guarantee that a camera works. “Found” uses RETRADE's `observed_at`, not
the seller's publication time or a later confirmation timestamp.

Unknown brands, prices and conditions remain visible by default. Active price
bounds require a known GBP asking price; zero is a real value. Unknown prices
sort last in both price orders. Unknown brand/condition have explicit choices.
Invalid, negative, over-precision or reversed price input produces an inline
error and preserves the previously applied view.

## Pagination and scope

The additional controls filter and sort **loaded finds**. The count says
“Showing X of Y loaded finds”; when a cursor remains, it explains that loading
older finds includes more listings in the same filters. A zero visible count
does not remove the Load older finds action or imply the full retained history
has been searched. Sorting never claims a global cheapest/newest result across
unloaded pages. No automatic sweep of seven days of listing payloads is added.

Text search still runs on the server before paging; the local controls apply
to the returned batches. Personal monitor choice and read/saved filters keep
their original server contract and ownership. Shared data remains a public,
read-only projection with no collector owner IDs, private monitor categories,
seller records or personal saved/read state.

## Ownership and state

`src/features/monitors/filters.js` is the pure presentation helper, loaded
between cloud transport and page UI by the existing authenticated loader.
`page.js` owns controls, validation presentation and preferences. The feature
stylesheet owns responsive layout. `config/assets.js` remains the asset allowlist;
the index and manifest generation rotate together to
`20261205-find-filters-staging`.

Only validated display preferences are remembered, under
`retrade:monitor-view-filters:v1:<environment>:<userId>`. No listing rows,
search queries, account data or credentials are stored by this feature. Missing,
denied or corrupt browser storage falls back safely. Account changes dispose
the existing page and load the next account's separate preferences.

Applied state is independent of the form draft. Automatic history reads and
manual Refresh preserve unfinished edits and focus. Incoming history renders
through the latest applied filters, including when a filter changed during a
request. Expanded older pages retain their existing new-find action; a new
candidate must match the applied view before that action is offered. Open
listing disclosures/focus retain the existing restoration behavior.

There are no schema migrations, Edge Function changes or new provider requests.
Seven-day listing retention, collection budgets, notification consent, device
subscriptions, production binding, stock and accounting remain with their
existing owners. This release does not create purchases from a viewed listing.

## Verification and release

- Pure helper tests cover price boundaries/zero/unknowns, strict input,
  safe preference recovery, brand aliases, condition and discovery time,
  deterministic ordering and input immutability.
- Synthetic browser cases exercise shared and personal views on desktop/mobile,
  later-page matches, an empty filtered batch, combined detailed filters,
  draft/focus preservation, delayed responses, reset, remembered account-scoped
  preferences and narrow control containment. Existing monitor browser entry
  points include them in Chromium and WebKit CI.
- Required gates are `npm run check`, `npm test` and `npm run build`, followed
  by independent review and the existing protected pull-request/Pages workflow.
  Hosted run and live acceptance evidence belong in the PR, not inferred here.
- The local runner cannot download the pinned browser binaries (HTTP 403),
  so hosted browser results are required before merge. No browser gate is
  skipped or weakened. Physical iPhone behavior still requires user observation.

Rollback is a revert of this frontend PR through the normal reviewed workflow;
no data or service rollback is required. An old stored filter-preference key
is inert if its reader is removed.
