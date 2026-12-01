# Camera monitor integration — 1 December 2026

This work continues the user's request to deliver the RETRADE camera-monitor
workflow using the available GitHub implementations as references. It extends
the existing staging service rather than deploying an unrelated bot.

## What was established with real requests

The existing public-session adapter already uses
`https://api.vinted.co.uk/svc-catalogue/items`. An endpoint replacement was not
the missing implementation step. Ordinary public requests now succeed both from
the development executor and from the actual staging Edge Function.

- The deployed `sourceCheck` returned HTTP 200, 50 normalized listings and 50
  recognized conditions at 20:41:49 UTC.
- An owner-scoped catalogue check renewed and persisted the anonymous public
  session, then returned 50 listings at 20:46:12 UTC. No personal Vinted login or
  token was requested.
- Category `3075`, without brand or search text, returned multiple camera makers
  and compact, mirrorless and film-camera titles. This is a useful broad source;
  the response does not prove the complete category hierarchy.
- Adding brand `217414` returned Canon on every sampled card. A separate
  status-2 query returned `very_good` on all 50 sampled cards.
- The four original supplied Canon URLs were checked twice, 30 seconds apart:
  eight successful catalogue requests and 400 observed rows, with no price or
  currency violations. Original gaps between £50/£51 etc. were preserved.
- All those pages were full. A successful first page does not establish complete
  coverage. Repeated IDs demonstrate overlap, and newly observed IDs do not prove
  publication time.

The redacted aggregate report is
[`LIVE_SOURCE_EVIDENCE_2026-12-01.json`](LIVE_SOURCE_EVIDENCE_2026-12-01.json).
It contains no account credentials, cookies, seller records or listing payloads.

### Live collection and renewal observation

A 12-hour staging trial started at 21:17:49 UTC on 1 December, ending at
09:17:49 UTC on 2 December. All ten enabled monitors established silent baselines.
At 21:35 UTC the service had committed 81 monitor checks with zero recorded scan
errors, storing 112 distinct listings, including nine first observed after the
baseline. These counts measure observed listings, not confirmed publication time.

The longer observation found a renewal defect that short successful requests did
not expose. At 21:45 a successful homepage response left the existing 21:46:11
expiry unchanged, but the worker counted it as renewed and the database imposed a
five-minute cooldown. Scanning then waited until 21:51. The normal bootstrap
recovered automatically at 21:51:02, issued a session expiring at 22:51:02, and
successful catalogue scanning resumed.

The follow-up fix counts renewal only when effective expiry advances. A successful
public-session response cannot make the database's own cooldown outlast a short
returned expiry, subject to a one-minute minimum; explicit provider retry times
remain authoritative. An existing session receiving successful HTML without a
usable replacement retains its saved identity and retries after a bounded pause.
Refusals still stop automatic access. The status projection shows an expired
session waiting for renewal rather than reporting current successful collection.
SQL-backed and connection regressions cover these cases. The live observation
above establishes ordinary expiry recovery, not a completed overnight test.

## Product changes

Saved UK search URLs can be pasted, previewed and saved. The parser retains the
supported category, brand, condition, size, colour and material facets, ordering,
currency and exact prices. Unknown filters and the unmapped game-platform facet
are rejected rather than silently broadening the search. Manual URL diagnostics
use the exact saved scope. Automatic scans share wider price windows only when
the owner and every non-price filter match, then apply each monitor's own limits.

The native builder also exposes title exclusions. Settings export contains only
portable monitor definitions; import previews the changes and creates paused
copies with notifications off. It does not restore account IDs, source sessions,
push subscriptions or old detection history.

The camera starter set has five contiguous asking-price bands and one broad
review feed:

| Asking-price band | Proposed minimum profit target |
| --- | --- |
| £0–£50 | £30 |
| £50.01–£100 | £30 |
| £100.01–£200 | £50 |
| £200.01–£350 | £75 |
| £350.01–£500 | £100 |

Every known camera model is eligible in every lower band. The source has no
manufacturer or keyword restriction. Exact aliases, generation checks and
accessory rejection run locally. Unknown models remain available in the broad
review feed; they do not inherit a higher model's resale value. The starter set
is installed idempotently using server-owned preset keys, without modifying the
historical Canon presets.

Profit targets are policy, not calculated margins. The economic module separates
asking price, buyer costs, preparation capital, resale proceeds, selling costs
and risk allowance. Unknown costs remain null. Seeded resale observations are
explicitly provisional; none is an approved valuation. Missing, mismatched,
stale, relisted or uncertain evidence cannot produce a supported profit alert.
The UI distinguishes target profit from estimated profit. Catalogue-match alerts
remain separate from buying recommendations.

## Restart and scheduling behaviour

The existing scheduler wakes once per minute with a six-request budget. There is
no promise that every monitor is checked exactly once a minute: multiple source
groups, pagination, the five-monitor claim limit and provider backoff can extend
the effective interval. The status and per-monitor last-success timestamps remain
the operational evidence.

The restart migration permits enabled feed-only monitors to run without forcing
phone-notification consent. It retains the existing 12-hour trial boundary.
Searches last scanned more than 15 minutes ago rebuild a silent baseline and
clear stale pending deliveries. Existing history and notification preferences are
retained. This prevents an October baseline from treating the current December
catalogue as a burst of new alerts.

Leases, owner/revision/session-generation fences, durable overlap, atomic match
and outbox writes, duplicate suppression, push receipts and refusal/backoff rules
remain in force. A 403 stops requests for that connection; this implementation
does not rotate identities, solve challenges or add proxy services.

## Ownership and deployment

- UI and portable settings: `src/features/monitors/page.js`, existing feature
  stylesheet and bridge.
- URL parser and query planning: `worker/monitors/src/search-link.mjs` and
  `recipe-source.mjs`.
- Camera data and decisions: `catalog/camera-market.json`, `camera-presets.mjs`
  and `engine/camera-economics.mjs`.
- Hosted authenticated API: `supabase/functions/monitor-service/index.ts`.
- Database change: `20261201204453_monitor_restart_baseline.sql`.
- Renewal follow-up: `20261201215131_monitor_session_renewal.sql`.
- Repeatable, bounded live diagnostic: `scripts/monitors-live-check.mjs`.

Only RETRADE-STAGING and its isolated database are targets. The public browser
manifest contains no worker modules, diagnostic data or credentials. Cache build:
`20261201-camera-monitor-engine-staging`.

## Verification and practical limits

The database regression verifies owner isolation, leases, initial and restart
silence, deduplication, outbox cleanup, retained history, trial expiry and receipts.
The API tests exercise the actual handler with substituted transports, including
saved-filter preservation and idempotent paused starter installation. These
offline checks are separate from the real provider observations above.

The full monitor browser suite passed locally in WebKit on desktop and mobile,
including saved URLs, exact filter previews, backup/paused restore, camera
starters and explicit unknown-profit display. Official Debian dependencies were
extracted into a user-local runtime after the normal host lacked them. Chromium
remained unavailable locally. GitHub browser CI and the deployed-page review are
separate release checks; their final outcomes are recorded in the pull request.

Still not established by the short source test: overnight access, marketplace-wide
coverage, a latency advantage over Resell Locker, physical-device receipt of a new
live match, or validated resale prices for all models. Existing Web Push is the
notification channel; there is no automated Discord ingestion or auto-buy path.

## Reproduce a source check

```sh
node scripts/monitors-live-check.mjs --help
node scripts/monitors-live-check.mjs --suite supplied-camera-bands --cycles 2
```

Use `--transport curl` only when the executor's existing network configuration
requires it. The adapter does not change proxy settings or browser identity.
The diagnostic bounds cycles and response sizes, stops on a refusal or rate
limit, never writes the database, and never sends notifications.

Rollback: revert the feature PR and redeploy the previous Edge Function version.
The migration is append-only; if its behaviour needs reverting, add a new
migration restoring the prior function body. Keep the restart baseline protection
unless a replacement explicitly handles stale discoveries.
