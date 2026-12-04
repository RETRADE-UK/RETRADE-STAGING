# Live public camera finds in the staging test account

**Subsequent shared-alert extension:** [Explicit device opt-in](SHARED_LISTING_ALERTS_2026-12-04.md)
adds the user's own shared-feed notification controls. The listing view and
collector ownership remain read-only; the original no-notification preview
described below is the PR115 baseline, not the later opt-in capability.

## User-visible problem

The camera collector was running for its registered staging owner, while
**Open populated test account** signed into a separate anonymous account.
Monitor bootstrap installed four paused Canon presets for each new account.
Anonymous accounts cannot connect a source or run automatic searches, so these
presets had no history. The empty default view prevented the user from reviewing
the real monitor output through the staging test entry.

## Read-only live view

Authenticated anonymous users now receive an explicit service-declared
`demoFeed: { enabled: true, readOnly: true }` mode. Monitors opens **Live camera
finds**, an aggregate of already collected public listings from approved staging
sources. Existing dummy accounts work without being recreated or reseeded.

Search, pagination, the normal thirty-second status refresh, immediate refresh
on foreground return and **Show new finds** use the existing page lifecycle.
The view shows public listing details, their observation time, source freshness
and a normal safe **View on Vinted** link. Opening that link does not mark a
private owner's listing read or perform a marketplace purchase.

The preview has no personal monitor picker, read/save filters, recipe editor,
comparison, source setup or phone-notification actions. It does not imply that
the dummy account's draft rules control collection. Registered accounts keep
the existing personal monitor experience. The dummy workspace's business data
remains its own synthetic, editable data; live camera finds are separate.

## Server and database boundary

The existing Auth verification happens before the anonymous branch. The service
does not accept a viewer-supplied owner or source monitor identifier for demo
reads. Personal `history`, `feed` and mutation operations retain their ownership
checks. No authentication or RLS protection is removed.

A private source allowlist controls which existing monitor results can contribute.
The append-only migration is `20261204165650_monitor_demo_feed.sql`.
`monitor_demo_feed_status()` and `monitor_demo_history(p_query, p_cursor)` are
service-only RPCs. Browser roles cannot read the private configuration or invoke
the RPCs directly. The database projects only approved public listing fields;
the service also enforces the response contract. Source owner and monitor UUIDs,
recipe definitions, custom rules, saved/read state, comparison history, session
material and push delivery details never enter the preview response.

The aggregate uses current revisions of nonarchived approved monitors and
confirmed, unexpired matches. Repeated listing IDs across categories become
one result. Cursor pagination uses observation time plus listing identity,
with a bounded page size. Search parameters are validated and bound.

The existing collector supplies the data. Demo page reads do not call Vinted,
start another trial, create recipes, change notification preferences or queue
alerts. No per-demo listing copies or additional listing-history store are
introduced. Source health is based on collector records, not the time the browser
fetched the page. Empty, stale and unavailable states remain explicit.

## Retention and economic evidence

Every displayed listing must still satisfy its original seven-day expiry.
Aggregating categories, creating a new dummy account or reopening the page
must not extend that lifetime. The existing retention job continues to own
physical cleanup; revoking a source removes its contribution immediately.

The preview reports recorded asking prices and neutral unknown-profit context.
It does not publish private buying thresholds or manufacture a valuation.
Marketplace availability, contents and condition require review on the listing.

## Verification and rollout

The regression suite covers authenticated anonymous reads without preset,
bookmark, comparison or provider writes; blocked direct RPC/private-table access;
allowlist isolation; expiry; cross-category deduplication; current revision;
search and cursor boundaries; and the absence of private fields in responses.
Browser checks exercise the read-only cards, safe listing navigation, hidden
mutation paths, search, pagination and refresh behavior. Registered-account
behavior remains covered by the existing suites.

`tests/monitors/demo-feed-database.cjs` executes real PostgreSQL semantics in
isolated PGlite and runs first in the ordinary test command. Existing test
commands remain in their original relative order.
`tests/monitors/demo-browser.cjs` runs with the existing desktop/mobile monitor
browser suite and has a focused WebKit step in compatibility CI.

Ship through an exact-head passing PR, then apply the new staging-only migration,
configure its source allowlist from the approved existing trial recipes, and
deploy the reviewed monitor-service source. Preserve the function's existing
gateway setting and handler authentication. The Pages build must pass its own
actual-merge checks and serve `20261204-monitor-demo-feed-staging`.

Final acceptance requires opening the populated anonymous test account itself,
seeing actual collected listing cards, and verifying the cards' safe URLs and
source timestamps. A registered-owner backend read alone does not pass this
user-facing regression. Record hosted migration/function versions and the live
browser outcome in the PR release evidence and existing hourly watch.

This is a staging-only release. Source changes can be reverted through a PR;
private source configuration can be cleared to stop sharing the preview without
changing the collector or owner history. No production promotion is included.
