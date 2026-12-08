# Mobile resume and Supabase capacity — 7 December 2026

## Scope and release state

This handover covers the mobile resume/cache release for staging and production, plus the completed **staging-only** database compaction. The verified staging-3 baseline, exact-head checks and deployment evidence are recorded in [staging PR #123](https://github.com/RETRADE-UK/RETRADE-STAGING/pull/123); production work is recorded in [PR #127](https://github.com/RETRADE-UK/RETRADE/pull/127). [Staging PR #121](https://github.com/RETRADE-UK/RETRADE-STAGING/pull/121) and the zero-revision follow-up [PR #122](https://github.com/RETRADE-UK/RETRADE-STAGING/pull/122) also completed their required checks and Pages deployments. The staging-4 runtime follow-up below handles a separately exposed legacy reconciliation shape. Each later source or workflow change requires its own checks and deployment.

The database maintenance preserved customer records and retained scheduler history. There is no customer-data deletion, RLS change, paid subscription or additional Supabase project. The later staging runtime follow-up adds two nullable columns already present in production, as documented below; it does not backfill or rewrite business rows. The production database was inspected read-only.

## Measured cold-reopen verification — 19:23 UTC

The deployed `20261207-mobile-resume-staging-3` build was verified using the
existing signed-in browser profile after the staging schema alignment. The
two retained item changes recovered and the UI displayed **Synced** at
19:23:02 UTC. Aggregate gateway logs confirmed two successful item PATCHes
and no application API errors during recovery.

| Fresh-document window (UTC) | Full reads across all 12 cached collections | Other cached-table reads | Clock checks | Schema checks | Mutations / API errors |
| --- | ---: | ---: | ---: | ---: | ---: |
| 19:23:16.070–19:23:31.429 | 0 | 0 | 2 | 1 | 0 / 0 |
| 19:23:31.429–19:23:39.000 | 0 | 0 | 2 | 1 | 0 / 0 |

Both reopenings restored Reports & Data and remained synced. All observed
requests returned HTTP 200. This is direct evidence that the persistent
workspace snapshot avoided full collection downloads after a fresh document,
not an inference from the sync badge. It measures request counts, not response
bytes, billing-period egress, or physical iPhone/Android startup time.

The later allocation-reader guard leaves this cache implementation unchanged.
Its final hosted checks, publication and Stock-screen observations remain
separate release gates, recorded in
[staging PR #124](https://github.com/RETRADE-UK/RETRADE-STAGING/pull/124) and
[production PR #127](https://github.com/RETRADE-UK/RETRADE/pull/127).

## App behavior and ownership

| Concern | Policy and owner |
| --- | --- |
| Intro animation | `index.html` stores successful intro completion durably in localStorage. A new document or loss of sessionStorage does not by itself replay the full introduction. Existing completed launches migrate from the earlier activity marker. Storage denial retains a safe session fallback. |
| Resume position | Core retains account-scoped safe top-level screen, filters and scroll preferences for seven days. `src/platform/lifecycle.js` calls the existing preference owners on visibility loss and `pagehide`, only after an authenticated workspace has settled. Record-detail screens and unfinished forms are not restored as editable drafts. |
| Workspace snapshot | `src/platform/workspace-cache.js` owns one current-account IndexedDB snapshot, with a **4 MiB UTF-8 payload ceiling** and **24-hour maximum age**. This is a disposable copy of twelve complete cloud collections. The limit is for this snapshot, not the browser's entire origin storage. |
| Freshness and isolation | Core verifies the authenticated session and schema, then reads the server revision before cache reuse. Account, project/environment, schema, format, revision, age and actual byte size must match. The current owner's durable and volatile outboxes must be empty and readable before and after the asynchronous cache read. Corrupt, incomplete, foreign-owner or oversized snapshots are rejected. A hit does not extend its lifetime. |
| Snapshot writes | New snapshots are detached from editable mapper output and saved only when the server revision is unchanged across the full read. Owner/load/local-write generations fence late completion. All API pages must finish before a collection is cached. |
| Photos and pending edits | Format 2 rejects snapshots containing binary images, blob URLs, signed image URLs or historical photo values that would require lossy removal. Eligible history JSON is preserved exactly; existing Format 1 snapshots are invalidated because they may already have lost a value. Pending edits always load the complete server baseline. The lossless policy also protects a new edit created after restoring a clean-account cache. Unreadable queue storage bypasses the snapshot. The existing durable write outbox remains separate and is never trimmed by cache eviction. Logout/account clearing invalidates in-flight cache writes. |
| App shell | `sw.js` returns an already-installed workspace shell from its static cache immediately. The service worker keeps the current and one previous asset generation; obsolete generations are removed on activation. API/business responses are outside the static cache. Optional exporters and launch images remain on-demand. |
| Installed storage | After a successful installed-app launch, the lifecycle owner checks storage persistence and estimates. A best-effort persistence request is retried no more than weekly. Denial or unavailable storage does not block normal loading. This does not keep the JavaScript process running in the background. |
| Foreground synchronization | The foreground coordinator coalesces wake/focus events and checks the small server revision row. Realtime changes trigger authoritative refreshes. A disconnected websocket alone no longer triggers a full twelve-table download; full fallback reads are bounded when the revision clock itself is unavailable. Pending local writes retain priority. |

A verified cache hit avoids the twelve collection reads; authentication, schema checks and a small revision check still take place. This is not a promise of a fully offline cold-start workspace. Operating systems may suspend or discard an app process, and browser storage can be cleared or evicted. The implementation restores state when available instead of attempting a permanent background process. The restore-on-restart policy follows [Apple’s launching guidance](https://developer.apple.com/design/human-interface-guidelines/launching). See the official [Chrome lifecycle guidance](https://developer.chrome.com/docs/web-platform/page-lifecycle-api) and [WebKit storage policy](https://webkit.org/blog/14403/updates-to-storage-policy/).

### Staging follow-up: pending recovery and zero revisions

After PR #121 deployed, an already-signed-in staging browser showed pending
sync. Read-only API metadata for 15:57–16:06 UTC contained **838 successful GETs**:
334 item revision probes, 168 item reads, 168 parts reads and 168 return-history
reads. No application mutation request reached the server in that trace.
Aggregate-only database checks then found **3,120 of 3,153 staging items at
revision zero**, across 26 owners; the inspected browser account had 120 of
120 at zero. Production had **373 of 373 items at positive revisions** and no
zero rows. Both databases already had enabled revision guards and a default of
one; those guards accept an exact zero base and increment a successful update
to one.

The frontend previously collapsed an existing zero revision and missing
metadata into the same sentinel. Its save path consequently probed the
existing row, fetched it for conflict recovery, and repeated without reaching
the conditional update. The staging follow-up, asset generation
`20261207-mobile-resume-staging-2`, records a fetched zero as a known base and
uses the existing `revision = 0` condition with `client_base_revision: 0`.
Unknown or malformed revisions remain distinct and cannot become trusted zero
through conflict recovery. No SQL migration or bulk revision update is used.

New zero-base queued writes carry explicit owner, month and complete business
baseline proof. Cold recovery requires that proof to match the freshly loaded
revision-zero row. Legacy unmarked zero entries, a changed owner or baseline,
newer server revisions and remote deletion retain the existing conservative
quarantine behavior. Existing recovery archives are preserved.

The same follow-up bypasses the disposable workspace cache whenever the
current owner's queue is nonempty or unreadable, including work staged during
the cache await. This gives pending recovery its full server baseline. PR #122
merged as `eb359b17aab386578877109582b7121fc959d892`; required push workflow
`47870646423` completed verification, build and Pages deployment successfully.
The next correction also covers edits first created after a clean cache hit.

The staging-2 core after those safety helpers measured **1,422,902 raw bytes**
and **384,573 gzip bytes** in the local inventory. The view-loader transfer
budget moves narrowly from 1,420,000 to 1,425,000 raw bytes (a 5,000-byte,
approximately 0.35% ceiling increase); all view ownership and behavior checks
remain in place. This permits the required recovery guards without a larger
script-order refactor. It is an asset inventory, not a measured mobile download
or frame-rate result.

### Staging-3 follow-up: confirmed recovery baseline and lossless cache

Full boot-order regression testing exposed a second recovery edge. Startup
repairs can legitimately change a hydrated item's state or sourcing date before
pending edits are replayed. Some repairs return a migration count and some do
not, so neither the mutable item nor the existing diff snapshot is a reliable
source of the original server proof in every branch.

The existing revision owner now records immutable zero-row business JSON and
the original server month only during cloud hydration, before read-time or
boot normalization. This metadata shares the revision map's reset, rollback
and successful-deletion lifecycle. New zero-base outbox entries store it as
`baseRevisionJson`; `baseItemJson` retains its existing business merge role.
The two production recovery owners, `initDB` and
`_v148RebasePendingIfNeeded`, capture a one-use recovery context from the
successful load's commit callback. Owner, session epoch, load generation and
workspace identity must still match when recovery runs. A missing or stale
context leaves marked work queued. Changed server data, a newer revision,
deleted rows and legacy unmarked zero work retain the conservative guard.
Financial normalizers, diff snapshots, accounting rules and SQL CAS conditions
are unchanged.

An additional test followed the opposite cache ordering: restore a clean cache,
create a historical edit, then cold-start with pending work. Removing a signed
photo value from cached history could give that new edit a different baseline
from the unchanged server. Format 2 therefore accepts only lossless snapshots
and rejects historical image content requiring removal. Format 1 records are
invalidated on read; clearing the disposable cache leaves the durable outbox
untouched. Exact historical comparison is retained, including rejection when
the server's actual history has changed.

Synthetic tests execute the actual producer startup, counted and uncounted
normalizers, cold startup and rebase owners, plus read-time normalization and
owner/session/generation races. Both cache orderings are exercised through the
real eligibility rule and layered stale-device guard. Independent source and
ordering review found no remaining issue in this scoped change. The staging-3
core measures **1,425,552 raw bytes / 385,334 gzip bytes**. Its inventory ceiling
moves narrowly from 1,425,000 to 1,430,000 raw bytes (5,000 bytes, about 0.35%)
for the confirmed-baseline safety helpers. All view ownership and behavior
assertions remain. This follow-up must pass its own full hosted browser checks
and Pages deployment before it is treated as released.

### Staging CI setup correction

The staging PR #123 head `877dbca6a835fa74c4b250c60b2662f8ab2edf00`
passed its full Chromium suite and safety checks. Compatibility failed during
environment preparation in run `47879368541`, before any compatibility test
ran. A single failed-job retry reproduced the infrastructure problem:

| Completed job | Failure time (7 December, UTC) | Setup evidence |
| --- | --- | --- |
| `146839634285` | 17:44:49 | Ubuntu 26.04, westus2; `azure.archive.ubuntu.com` downloads reached the existing 15-minute installation limit while fetching browser OS dependencies. |
| `146861299275` | 18:16:00 | Ubuntu 26.04, us-west-2; `us-west-2.ec2.archive.ubuntu.com` reached the same limit during the 176 MB dependency download. |

Both browser jobs now use
`mcr.microsoft.com/playwright:v1.62.1-resolute`, matching the exact locked
Playwright version, with `--init --ipc=host` and Bash. The image supplies the
browsers and OS dependencies, so only the per-job installation command and its
installation-only timeout are removed. The host runner, Node 22, `npm ci`,
every test command and assertion, test deadlines, permissions and artifact
uploads remain unchanged. Future Playwright dependency upgrades must update
the image version together. This staging-only workflow correction requires
a fresh complete CI run on its own head and the normal post-merge verification
and Pages deployment; use PR #123 for those final results. Production source
and its successful CI are unchanged by this setup repair.

### Staging-4 runtime follow-up: legacy reconciliation allocation

PR #123 merged as `3a7c9ad0b8b3c478dfd9d9dd1f7bd0d1c97d7c77`. Its required
post-merge workflow `47894291389` passed safety, Chromium and WebKit verification,
then completed the actual Pages deployment. Runtime verification at 19:13:52 UTC
confirmed staging-3. Opening Stock then exposed an existing consumer mismatch:
two guards called `.some()` on `resultingAllocation`, but the staging seed
`20261016160315_staging_rolling_test_account.sql` writes `{}` for both prior and
resulting allocations. Aggregate-only inspection confirmed all 26 staging
reconciliation rows used that empty-object shape. The cloud loader preserved
the data correctly; this is not a cache serialization change.

One shared read-only `_saleReconciliationReason(itemId)` now serves Stock
purchase splitting and bulk sale changes. An empty object is the documented
legacy no-extra-allocation value; current arrays of item/amount entries retain
their meaning. Attached items, target sale items and allocation members remain
protected, including zero-share members. Unsupported nonempty shapes and
malformed members return a review reason instead of throwing or treating the
record as absent. Raw reconciliation JSON, amounts, mappers and pending edits
are unchanged. No migration or cleanup of these allocation records is needed.

The actual-owner Node regression first reproduced the exact runtime TypeError
and now passes. It also executes the real reconciliation producer, verifies
unrelated stock/sales remain usable, blocks unsafe members/unknown shapes, and
checks financial JSON and mapping preservation. Existing Stock and sale-selection
browser suites include the legacy object fixture. The generation is
`20261207-mobile-resume-staging-4`; core measures **1,426,585 raw bytes /
385,642 gzip bytes**, below the unchanged 1,430,000-byte ceiling.

The same runtime observation separately found two item PATCH requests returning
`PGRST204`: staging lacked the already-written nullable
`arrangement_model_override` and `partner_agreed_amount` fields that exist in
production. The staging-only alignment was applied at **19:21:32 UTC** and is
recorded in
[`20261207192132_staging_item_partner_columns.sql`](../../supabase/migrations/20261207192132_staging_item_partner_columns.sql).
It adds nullable text/numeric columns and the same arrangement-model constraint
as production, with no defaults or backfill. Verification at **19:21:40 UTC**
confirmed their definitions and unchanged counts of **3,153 items, 364 parts,
728 returns and 26 reconciliations**. Item RLS, policy definitions and trigger
signatures remained unchanged. Production was not modified.

The application guard does not remove financial fields from write payloads,
clear the outbox or replay archived work. The reload made the twelve full
collection reads once and did not repeat the former revision/item/parts/returns
conflict-read loop. Final browser and server-log verification must distinguish
the shape fix from the separately completed schema alignment.

## Supabase findings and completed intervention

Organization metadata confirmed the existing **Free** plan. All sizes below are measured database allocations; MB uses 1,000,000 bytes. They are not monthly billing averages or total machine disk/WAL usage.

### Immediate staging comparison

| Measurement | Before | After |
| --- | ---: | ---: |
| Database bytes | 345,255,059 | **51,489,939** |
| Database MB | 345.26 | **51.49** |
| `cron.job_run_details` bytes | 304,988,160 | **11,223,040** |
| Retained cron rows | 11,036 | **11,036** |
| Inventory rows | 3,153 | **3,153** |
| Auth user records | 28 | **28** |
| Supabase Storage object records | 0 | **0** |

**293,765,120 bytes were reclaimed: approximately 293.77 MB, or 85% of the staging database.** Retained scheduler rows and all checked customer/account counts were unchanged.

The cause was historical scheduler-table bloat. Before maintenance, approximately 10.2 MB of live row content occupied a 305 MB relation. Live rows were scattered across the relation, including its final page; ordinary vacuum could reuse empty space but could not substantially shorten the file. Autovacuum had run, so repeatedly deleting more records was not the required fix.

The recorded one-time statement, executed successfully against staging, was:

```sql
-- Historical maintenance record: staging only, executed 7 December 2026.
-- Run as a standalone statement, outside a transaction block.
VACUUM (FULL, ANALYZE, SKIP_LOCKED) cron.job_run_details;
```

This is **not a recurring maintenance recommendation**. `FULL` rewrites the table, requires temporary space and holds an exclusive table lock while running. `SKIP_LOCKED` avoids waiting for the initial conflicting table lock, but does not eliminate every possible index-lock wait. Use any future rewrite only after measuring material bloat and arranging an appropriate maintenance window. Do not truncate, change ownership of, or rebuild the managed cron extension. Official references: [PostgreSQL 17 VACUUM](https://www.postgresql.org/docs/17/sql-vacuum.html) and [Supabase space reclamation](https://supabase.com/docs/guides/database/postgres/data-deletion).

### Follow-up after compaction

At **14:38:54 UTC on 7 December**:

- Database: **51,547,283 bytes**; cron relation: **11,272,192 bytes**.
- Latest minute scheduler job succeeded at **14:38:00 UTC**.
- Failed minute jobs in the preceding twenty minutes: **0**.
- Supabase health checks completed with **no issues**.
- Inventory/auth/Storage counts remained **3,153 / 28 / 0**.

The small increase after compaction reflects continuing normal operation. The earlier production read measured **17,665,171 bytes (17.67 MB)**. No production compaction was needed.

An earlier read-only checkpoint at **15:02 UTC** measured the staging app database at **51,743,891 bytes** and the sum of all databases in its Postgres cluster at **67,017,525 bytes**. Production remained at **17,665,171 bytes** for the app database and **32,938,805 bytes** across all databases. The broader totals include the other system/template databases and are the more conservative comparison with the advertised per-project database allowance; they are still separate from WAL and full disk usage. The staging minute job last succeeded at **15:02:00 UTC**, with **zero failures** in the preceding twenty minutes.

The subsequent aggregate-only checkpoint recorded:

| Measurement | Staging at 17:31:43.580719 UTC | Production at 17:31:42.702737 UTC |
| --- | ---: | ---: |
| App database bytes | 52,423,827 | 17,665,171 |
| All three database allocations, bytes | 67,697,461 | 32,938,805 |
| Growth in each allocation measure since 15:02, bytes | 679,936 | 0 |
| Items | 3,153 | 373 |
| Auth users | 28 | 5 |
| Storage objects | 0 | 0 |

Staging `cron.job_run_details` occupied **11,763,712 bytes** and retained
**11,075 rows**. Its minute job remained active and last succeeded at
**17:31:00.084097 UTC**. Both minute-job and all-cron failures in the preceding
twenty minutes were **zero**. Both project health checks completed with no
reported issues. Item/auth/Storage counts remained unchanged; production's
two database allocation measures were exactly unchanged. These are database
allocations, not monthly egress or full disk/WAL measurements.

### Existing retention remains in place

The staging retention migration from 4 December already keeps listing payloads and telemetry for seven days, and retains small dedup identities for up to thirty days / 5,000 identities per monitor. The five-minute cleanup also removes completed known monitor scheduler records older than seven days. Hourly telemetry pruning is active. No expired listing or telemetry backlog was found during this audit.

The minute collector executes one scheduled HTTP invocation per minute; it is not a five-second invocation loop. Eleven tiny October history rows belonging to an unscheduled job were intentionally outside the existing scoped retention policy and were retained. The compaction did not broaden deletion scope. Supabase documents that [cron run history requires explicit retention](https://supabase.com/docs/guides/cron/quickstart).

Before compaction, representative schema allocations were: cron **305.04 MB**, public business/monitor tables **16.20 MB**, private monitor tables **8.82 MB**, Postgres catalogs **11.94 MB**, auth **1.59 MB**, and networking **1.12 MB**. Customer inventory and uploaded files were not the principal pressure.

## Current allowances and launch capacity

Official allowances were checked on 7 December 2026:

| Resource | Free allowance |
| --- | --- |
| Database | 500 MB per project, as advertised in the billing table |
| File Storage | 1 GB across the organization |
| Uncached egress | 5 GB per billing period across the organization |
| Cached egress | Separate 5 GB allowance |
| Edge Function invocations | 500,000 per billing period |
| Monthly active users | 50,000 |

Sources: [Supabase billing](https://supabase.com/docs/guides/platform/billing-on-supabase), [egress](https://supabase.com/docs/guides/platform/manage-your-usage/egress), [Storage size](https://supabase.com/docs/guides/platform/manage-your-usage/storage-size), and [function invocations](https://supabase.com/docs/guides/platform/manage-your-usage/edge-function-invocations).

The stored-data footprint does not justify a subscription upgrade now and provides useful room for an initial launch. It does not establish an exact supported user count: photo volume, retained trading history, monitor workloads, request rates and bandwidth determine practical capacity. Auth account counts include test/demo accounts and are not MAU measurements. Database size, physical disk usage and billing-period enforcement are different measures; consult [database and disk size guidance](https://supabase.com/docs/guides/platform/database-size) alongside the organization Usage page.

**Billing-period egress was not measured.** Gateway response lengths were incomplete and must not be presented as total egress. Approximately 1,413 function-edge events were observed in a twenty-four-hour sample, but this is not the billing dashboard's monthly total. Frontend caching reduces future transfers; it cannot reduce bandwidth already served in the billing period.

## Reproducible read-only checks

Run these against the intended project. They return aggregate metadata and contain no customer rows or credentials:

```sql
select now() as observed_at,
       pg_database_size(current_database()) as app_database_bytes,
       (select sum(pg_database_size(datname)) from pg_database) as all_database_bytes;

select schemaname, relname,
       pg_total_relation_size(relid) as total_bytes,
       pg_relation_size(relid) as heap_bytes,
       pg_indexes_size(relid) as index_bytes,
       n_live_tup as estimated_live_rows,
       n_dead_tup as estimated_dead_rows,
       last_autovacuum
from pg_stat_user_tables
order by pg_total_relation_size(relid) desc
limit 20;

select n.nspname as schema_name,
       sum(pg_total_relation_size(c.oid)) as total_bytes
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where c.relkind in ('r', 'm') and n.nspname not like 'pg_toast%'
group by n.nspname
order by total_bytes desc;

select bucket_id, count(*) as objects,
       coalesce(sum((metadata->>'size')::bigint), 0) as file_bytes
from storage.objects
group by bucket_id;
```

For staging, which has the cron extension:

```sql
select pg_total_relation_size('cron.job_run_details') as allocated_bytes,
       count(*) as retained_rows,
       sum(pg_column_size(d)) as logical_row_bytes
from cron.job_run_details d;

select j.jobname,
       max(d.end_time) filter (where d.status = 'succeeded') as last_success,
       count(*) filter (where d.status = 'failed') as failures_in_window
from cron.job j
left join cron.job_run_details d on d.jobid = j.jobid
  and d.start_time >= now() - interval '20 minutes'
where j.jobname in (
  'retrade-monitor-minute',
  'retrade-monitor-telemetry-retention',
  'retrade-monitor-listing-retention'
)
group by j.jobname;
```

## Validation and next checks

- Focused Node cloud-cache contract tests pass. They exercise the real load owner with synthetic data: twelve-read avoidance, changed revisions, complete pagination beyond 1,000 rows, account/session fences, interrupted loads, detached raw snapshots and local-edit races. The staging follow-up additionally runs the real lossless eligibility rule and stale-device recovery guard: pending history edits receive the complete server baseline, a clean cache cannot manufacture a different historical base for a future edit, and changed server history still rejects recovery. Late pending work, malformed/unavailable queue storage and the volatile safety copy all bypass cache reuse without removing an entry.
- The IndexedDB browser suite passes syntax validation and supports Chromium and `--webkit`. It covers actual cross-document persistence, sessionStorage loss, byte/age limits, old-format invalidation, denied storage, non-mutating rejection of lossy historical-photo snapshots and late writes after clear.
- Hosted verification includes actual Chromium and WebKit IndexedDB tests and desktop/mobile reopening tests. The linked release PRs record the final complete-suite and deployment outcomes. Local browser binaries were unavailable; no physical-device performance pass is claimed.
- Browser integration exposed a production-only missing launch-destination signal; the central launch owner now publishes it before settlement listeners run. Unit tests execute that actual owner instead of seeding a synthetic destination. The staging accounting fixture now models the backend owner-filter/pagination contract, preserving its original foreign-account exclusion assertions.
- Focused sync tests exercise the actual revision and layered recovery code: verified zero updates once with the exact CAS payload; unknown, malformed, noninteger and unsafe revisions cannot become zero; stale zero cannot overwrite revision one or child history. Actual startup-produced zero-base work survives counted/uncounted and read-time normalization through both cold-init and rebase owners. One-use fresh-read receipts enforce owner/session/generation/workspace provenance; diagnostics without a receipt preserve the queue. Legacy or mismatched pending work remains preserved in quarantine. Verified zero deletes retain the revision predicate and clear their proof metadata.
- Physical iPhone/Android acceptance should cover ordinary background/foreground, a new app document after process loss, a long absence, switching accounts, a server edit from another device, disabled storage, and an unsent local edit. Verify that no repeated intro occurs after successful completion and that cache failure still permits cloud loading.

At launch, review the organization Usage page and database relation sizes regularly, preserving headroom rather than waiting for an enforcement limit. Use warnings around 60–70% of the relevant allowance as an operational policy, not as a Supabase requirement. Check retention jobs and a daily/weekly growth trend; add only small aggregate samples if automation is later requested. Revisit image compression/upload caps when Storage is actually used, and measure high-volume monitor RPCs before expanding monitoring concurrency. Do not trade away accounting history or the durable write outbox to reduce cache size.

## Rollback

Revert the application release through the normal PR workflow and publish a new asset generation. The disposable IndexedDB snapshot is not authoritative; disabling its use falls back to complete cloud reads. Preserve the existing durable write outbox. The completed compaction preserved records and requires no reverse data operation. No migration rollback is associated with this release.
