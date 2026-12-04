# Monitor retention — 4 December 2026

Oskar requested no more than seven days of listing history and prioritised fast,
useful discovery. This migration bounds storage without waiting for resale
valuations or changing search/alert preferences.

## Policy

| Data | Retention |
| --- | --- |
| Listing titles, photos/URLs, prices, descriptions and matching results | Seven days from the earliest observation of that identity in a monitor |
| Saved/read monitor bookmarks | Expire with the listing; Saved does not create a permanent archive |
| Listing notification payloads and delivery diagnostics | At most seven days, or earlier when their listing expires |
| Discord comparison observations | Seven days; linked observations also leave when their listing expires |
| Existing tick diagnostics | Existing seven-day policy unchanged |
| Completed scheduler logs for the three named monitor jobs | Seven days; unrelated jobs, running jobs and unverified orphan jobs are excluded |
| Compact retired identities | Monitor ID, listing ID and expiry only; maximum 5,000 per monitor, expiring after 30 days unless observed again |

The compact identity memory prevents a listing deleted from history from returning
as another new alert. Repeated sightings extend this small record at most once a
day. There are no titles, photos, prices, descriptions or matching results in it.
When the 30-day or count limit removes an identity, an exceptionally old resurfaced
listing may be treated as newly observed again; this is a deliberate bounded
memory tradeoff. The existing 500 overlap IDs per recipe remain unchanged.

Stock, purchase, sales, costs, accounting and ordinary workspace data are outside
this cleanup. A purchase recorded in Stock is independent of the temporary
monitor listing. Recipes, revisions, enabled/notification choices, trial windows,
source cooldowns, baselines and scan counters are preserved.

## Implementation and concurrency

`20261204131605_monitor_listing_retention.sql` adds a derived `expires_at` to
`monitor_matches`. Existing identities receive the earliest observation across
their revisions plus seven days. A private insertion/update guard retains that
expiry on new revisions while preserving the original per-revision observation
timestamps. Nonfinite or materially future observation times are rejected.

The guard also prevents an expired or retired identity from recreating a payload.
The existing transactional commit's `INSERT ... RETURNING` then yields no new
confirmation, so no duplicate notification is enqueued. The ordinary automatic
catalogue path and saved-session sample path use the same guard.

The guard and cleanup take the same recipe row lock used by normal commits and
session samples. Cleanup skips a row already locked by another transaction and
does not change leases or retry settings. Each cleanup handles at most 30 monitors
and 1,000 expired listing identities per monitor. It deletes all revisions of a
selected identity and its related monitor state together.

Owner RLS and the history/feed RPCs hide expired content at the seven-day boundary,
before filtering or pagination. The push claim removes expired queued payloads
before claiming delivery work. Physical deletion runs every five minutes, even
when automatic scans are paused. A large historical backlog can require several
bounded runs; those expired rows are already unavailable in the user feed.

The same cleanup removes up to 10,000 old completed `cron.job_run_details` rows
per call, and only for `retrade-monitor-minute`,
`retrade-monitor-telemetry-retention` and `retrade-monitor-listing-retention`.
These scheduler logs were the main storage consumer in the pre-release inspection.

## Deployment and verification

The migration was created with Supabase CLI 3.5.0. Apply only to the isolated
staging project after the branch's required checks pass. No worker deployment is
required for the retention contract; current commits and read RPC names remain
compatible. The parent release separately owns matching/UI improvements.

After applying, call `monitor_private.prune_listing_history()` until the historical
backlog has drained. Its JSON result reports actual deleted row counts. A result
of 10,000 `cronRuns` or 1,000 identities for a monitor can mean another batch is
needed. Check the remaining eligible rows, the scheduled job, and its next actual
successful execution. Keep aggregate trial summaries before the source evidence
ages out.

Ordinary `VACUUM` can make the released pages reusable. It does not promise that
the database's allocated disk size immediately falls. Do not use `VACUUM FULL`
during active monitoring merely to make the dashboard number smaller.

`tests/monitors/retention-database.cjs` exercises real SQL in an isolated PGlite
database: age filtering, all-revision expiry, saved bookmark deletion, actual
automatic/session commit suppression, baseline and single-alert behaviour,
outbox expiry, owner/private permissions, 5,000-ID/30-day bounds, bounded backlog
draining, scheduler-log scope and unrelated business-data preservation. It does
not claim a measured simultaneous hosted transaction race; concurrency is guarded
by the shared PostgreSQL parent-row lock and `SKIP LOCKED` cleanup design.

Rollback can stop the new cleanup schedule and restore reviewed function/policy
definitions through an append-only migration. Deletions are intentional expiry
and cannot be reconstructed from Git. Do not roll back by restoring an old payload
archive or clearing duplicate-suppression identities to recreate alerts.

Deployment state and actual reclaimed/reusable storage are recorded in the main
release report after hosted verification; creating this file does not establish
that the migration has been deployed.
