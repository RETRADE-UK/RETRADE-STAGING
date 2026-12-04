# Fast camera finds and bounded storage — 4 December 2026

The user prioritised useful listings quickly enough to review and purchase,
seven days or less of listing storage, and the most reliable collection engine.
This staging change continues the existing native monitor service. The twelve
previously enabled monitors were saved search recipes, not twelve engines.

## Source choice and current trial

Keep compatible searches on the existing shared collection engine. At
13:20:26 GMT on 4 December, the redundant isolated £100.01–£200 comparison
was paused through the normal revision-checked save operation. Its revision
advanced from 1 to 2 while its baseline and history were retained. Eleven useful
categories remain enabled; the other recipes and notification preferences did
not change. This pause is intentional and must not be undone by the trial watch.

The completed comparison ran from 22:51:24 GMT on 3 December to 10:51:24 GMT
on 4 December. It includes the recorded v25 CPU termination and repair, so it
was not uninterrupted. After v26 resumed at 23:08:41, 703 completed scheduler
ticks succeeded, making 3,324 catalogue requests and 3,378 monitor commits,
with eleven session renewals and no new failed or overdue unfinished tick.

The fair overlapping comparison excluded the union of 30 warm-up identities:
five novel IDs were common, one was shared-only, and none was isolated-only.
Shared completed 267/279 scans and isolated 268/271. Timings varied in either
direction. These small observational results support removing duplicate work;
they do not establish a market-wide winner or exhaustive coverage. Shared source
bounds depend on co-claimed recipes, and both options used the same request budget.

The current second trial runs from 11:21:11 to 23:21:11 GMT on 4 December.
Its paired checkpoint immediately before the pause excluded 38 historical and
warm-up identities after the 11:29:02 baseline cutoff: one common new identity,
one shared-only, none isolated-only. The paired experiment ends at the pause;
later arrivals cannot count as misses by the paused recipe. At 13:22 GMT the
source remained verified, automatic and HTTP 200, with 556 successful checks,
zero source errors and a normal session renewal through 14:21 GMT.

The bounded worker still claims up to five recipes and makes up to six actual
catalogue requests per tick. The previous trial revisited individual recipes
about every 147–155 seconds on average, with gaps around five minutes at most.
This is observed cadence, not an instant-discovery guarantee.

## Useful results without a valuation delay

The feed and ordinary alerts already permit matched listings with unknown
profits. This change does not invent resale values or add a profitability gate.
The user can follow the listing and review condition, contents and checkout
costs as soon as the source supplies it. The existing above-£300 profit target
remains valuation context, not a new requirement to display a useful find.

The previous trial's two genuine listing pushes were accepted by the provider
about 2.8–2.9 seconds after their alert-enabled recipe committed. A Canon 60D
appeared in a broader feed-only search roughly 34 minutes before an alert-enabled
recipe found it. That gap concerned source/search discovery, not a 34-minute push
queue. Physical-device received/displayed receipts remain unverified; do not
equate provider acceptance with the user seeing a notification.

Recognition now prevents a Ricoh FF-700D alias from becoming a Canon 700D in
both camera feeds and legacy Canon rules. Broad review can retain that camera
with an unknown identity. Standalone flash/tripod products are rejected while
explicit camera-and-accessory bundles remain eligible. Explicit Canon/EOS/Rebel
titles still work when seller brand metadata is absent or mistagged.

Recognition-only entries cover Canon EOS 6D, 6D Mark II and R100, plus Sony ZV-1,
ZV-1 II/ZV-1M2, ZV-1F and ZV-1A. Generation-specific names remain separate.
The catalogue carries manufacturer identity references and no new valuations.
This fixes observed examples without claiming perfect camera classification.

## Seven-day retention

At the pre-change storage check, the database used about 317 MB. Monitor listing
rows occupied about 3 MB (1,894 rows, 1,077 older than seven days). Scheduler run
details occupied about 291 MB, including 92,376 completed monitor-minute runs
older than seven days. Listing cleanup alone would not address that main cause.

The append-only migration `20261204131605_monitor_listing_retention.sql` owns:

- A seven-day payload lifetime from the first observation of a listing within
  its monitor, retained across rule revisions. Server-side read boundaries hide
  expired results immediately, including saved monitor bookmarks.
- A scheduled bounded cleanup of expired match payloads, related comparison and
  read/saved state, notification payloads, and completed logs belonging to the
  monitor scheduler jobs. Other jobs and unrelated business data stay outside
  this operation.
- Private ID-only duplicate memory, limited to 5,000 identities per monitor and
  30 days after refresh. It contains no title, photo, description, price or result.
  This stops routine cleanup turning the same old listing into another alert.
- Parent-recipe locking shared with commits, bounded batches and skipped locked
  recipes. Expired queued listings cannot be claimed for delivery.

The [retention runbook](RETENTION_2026-12-04.md) records the detailed SQL contract,
private-memory bounds, test coverage and deployment verification queries.

Saved monitor bookmarks follow the seven-day listing lifetime. Purchased stock,
purchase records and accounting have their own existing persistence and are not
monitor listing history. The cleanup does not change them.

Drain the old eligible backlog in repeated bounded calls after deployment.
Ordinary vacuum makes deleted space reusable; a smaller row count is not proof
that allocated database bytes have already shrunk. Avoid an exclusive table
rewrite merely to report a smaller size while scans are running.

## App freshness and ownership

`src/features/monitors/page.js` owns the existing thirty-second saved-result
poll plus immediate refresh when the workspace becomes visible again. These
reads contact RETRADE's stored status/history, not Vinted. Concurrent lifecycle
events share a background refresh; editing, connection operations and example
previews retain their existing guards.

When the user has loaded older finds, background checks inspect the current
head and offer **Show new finds**. Cards, reading position and focus remain
stable until the user asks to return to the newest page. Request generations
prevent stale results from overriding a newer selection or user history action.
The view removes its listeners and timers when disposed. Finds states that
listings are kept for seven days.

`tests/monitors/freshness-browser.cjs` runs synthetic desktop/mobile lifecycle
and pagination regressions from the existing monitor browser suite. It can also
run standalone, with `--webkit` for that engine. It does not contact real
accounts, the catalogue or push providers.

The camera catalogue and matching remain under `worker/monitors/src/`.
Database retention tests are in `tests/monitors/retention-database.cjs` and are
included in the normal browser CI command alongside the existing database suites.
Public asset ownership and classic script order are unchanged. The cache
generation is `20261204-monitor-fast-finds-staging` in `config/assets.js` and
the source shell.

## Rollout and verification

PR #113 was already merged as `0ff5f597bab60ee6258577c6d7955f9a1c491b71`;
its actual-merge Pages workflow and served comparison build were verified.
Do not re-merge that earlier release. This follow-up uses its own branch and PR.

Run the complete safety/build, database and browser checks on the exact new
head before merging. The local environment could not download Playwright's
Chromium binary (HTTP 403 from its configured distribution host), so successful
hosted browser CI is required; syntax checks are not a browser-test substitute.

Apply the retention migration to staging and deploy the reviewed monitor-service
source with all relative dependencies. Preserve the existing gateway JWT setting:
the handler checks the user session or private operator token itself. Verify
cleanup counts, access boundaries, current enabled recipe count and successful
scans/renewal after deployment. Verify the actual merge's Pages checks and deploy,
then the served build generation and new UI. Record actual migration/function
versions and CI/deploy evidence in the PR release record and the ongoing watch.

No production promotion is part of this release. A source rollback does not
recover expired listing payloads; seven-day cleanup is intentional. Preserve the
retention migration and use an append-only repair for any database defect.
The independent twelve-hour trial remains bounded, with its aggregate saved
before any healthy restart. The hourly watch reports material changes and
failures rather than repeatedly announcing an unchanged healthy state.
