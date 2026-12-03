# Camera monitor comparison — 3 December 2026

The user asked for a status report followed by continued staging implementation
and testing. This release preserves the existing RETRADE monitor, its saved
recipes, the isolated staging database, and the normal public-session source.

## Completed overnight trial

The observed trial ran from 21:17:49 UTC on 1 December to 09:17:49 UTC on
2 December. It stopped at its intended 12-hour boundary. It was still paused
when audited on 3 December; this was not continuous operation across both days.

| Observation | Recorded result |
| --- | --- |
| Scheduled invocations | 720 |
| Scheduled HTTP responses | 719 HTTP 200; one HTTP 400 |
| Successful monitor commits | 3,435 |
| Stored match rows / distinct listings | 229 / 212 |
| Distinct listings first observed after baseline | 109 |
| Stored price or currency violations | 0 |
| Numeric profit estimates / profit-qualified matches | 0 / 0 |
| Genuine listing pushes accepted by provider | 1 |
| Confirmed device received/displayed receipts | 0 |

The connection's old scan-error counter was zero despite the scheduled HTTP 400
at 01:42:01 UTC on 2 December. Its response body had expired by the audit, so the
underlying exception cannot be identified. The old handler could convert an
unexpected server failure into HTTP 400 or swallow a scan exception into an
otherwise successful tick. A zero source-error counter therefore did not prove
that every scheduler invocation succeeded.

The retained final six hours contained 1,745 commits, 1,048 catalogue requests
and six effective session renewals. Per-monitor mean intervals were about
121–126 seconds, with observed maximum gaps of about 240–241 seconds. Thirteen
retained scan diagnostics were incomplete because of pagination limits. These
measurements establish sustained observed operation, not marketplace-wide
coverage or an exact detection SLA.

Broad discovery stored 211 rows, of which 195 had no recognised exact camera
model. The known-model bands stored 17 overlapping rows representing 16 distinct
listings. The source did not establish complete kit contents, working condition,
checkout costs or dependable resale values. It is useful for discovery; it is
not yet a validated buying recommendation engine.

Sanitised evidence:
[overnight aggregates](OVERNIGHT_EVIDENCE_2026-12-03.json) and
[unapproved resale observations](CAMERA_RESALE_REVIEW_2026-12-03.json).
Neither file contains user IDs, source sessions or private listing payloads.

## Options being compared

1. **Existing shared price searches.** Compatible monitors can reuse the same
   wider catalogue pages. This reduces requests but a busy part of a category
   can occupy the bounded pages before another price band appears.
2. **Separate £100.01–£200 checks.** An otherwise equivalent camera monitor
   uses its exact source price range. This is a feed-only comparison copy.
3. **Canon bundles and open review up to £500.** A Canon category/brand search
   retains promising bundles above £200 for manual review. It uses the owner's
   existing title exclusions and warning terms, with notifications off.

The existing five model bands, broad camera review, and four historical Canon
monitors retain their saved settings. The two extra experiments increase the
enabled total from ten to twelve. The worker still claims at most five monitors
and makes at most six actual catalogue requests per scheduler tick. Each
individual monitor can therefore wait several minutes; isolated searches trade
some request sharing for a more focused source window.

The Canon open review uses camera category 3075, Canon brand 217414 and a £500
asking-price ceiling. Its bundle mode is permissive: the legacy "required
two-lens bundle" rule intentionally has stricter lens-name semantics and can
exclude a promising listing merely titled "700D with two lenses". Existing
legacy rules are preserved.

### What the comparison can establish

Compare actual first-observation times, common and exclusive item IDs,
per-monitor intervals, provider requests, incomplete scans and usable matches.
Separate initial silent baselines from later observations. A listing found only
by one recipe is an observed difference; timing, pagination and title changes
must be considered before calling it a missed listing.

A synthetic regression demonstrates the crowding mechanism: 100 cheaper rows
fill a two-page shared scan before ten target-band rows, whereas the exact
target-band query returns its ten rows. This is not a measured live miss rate.
There are no paired Discord observations, so no Resell Locker speed or coverage
claim is supported.

The effective shared source bounds depend on the compatible peers claimed in
that tick. Both options also share the same worker and request budget. This is an
operational comparison under the current scheduler, not an independent randomised
test. Start the new-find comparison only after both baselines are complete and
exclude the union of warm-up identities; retain the recipe revisions used.

## Implementation

The sourcePriceMode field accepts shared or isolated. Shared is the default and
is omitted from normalised recipes to preserve old serialisation and grouping.
Isolated grouping includes exact bounds and cannot accept a different supplied
price scope. Owner and every non-price filter remain part of source isolation;
equivalent exact queries may still share cached responses. The native builder,
summary, duplication, export and paused restore carry this setting.

Internal cycle-budget exhaustion is distinct from provider errors. Pages that
were successfully fetched remain available as incomplete progress. A monitor
that obtained no page is deferred without a successful commit or baseline.
Later monitors can still reuse cached pages after the network budget is spent.
Provider refusals and malformed source responses keep their existing handling.

Each authorised scheduler tick now records a start and bounded outcome in
monitor_private.tick_runs. Service-only RPCs retain outcome, stage, allowed
counters and at most five monitor diagnostics for seven days. They exclude
credentials, raw error messages, source bodies, titles and URLs. Unexpected scan,
push or cleanup failures return a redacted HTTP 503. Both token-fenced cleanup
operations are attempted even when one fails. A definite busy lease leaves the
other worker's lease alone.

Telemetry is best effort when the database itself fails. A fixed console event
and failed HTTP response are fallbacks; this cannot guarantee that an unavailable
database logs its own outage. A handled source refusal can have a successfully
completed orchestration record, so also inspect connection state and diagnostic
stage/HTTP status. An unfinished start is evidence to investigate, not proof of
its cause.

The camera policy retains the £75 default for the £200.01–£350 asking-price band,
but applies at least £100 profit when acquisition capital strictly exceeds £300.
Capital includes buyer fees, inbound delivery, repairs and missing accessories.
Known amounts can establish this lower bound while missing amounts stay unknown.
Higher requested targets remain effective. UI policy text comes from the server.
The new policy does not approve any resale valuation.

Explicit lighting-product and vehicle-manual contexts are checked before shared
model-number aliases. Camera bodies with manuals or lighting accessories remain
reviewable. This is a bounded context improvement, not proof of perfect product
classification.

## Ownership and rollout

- UI and portable settings: src/features/monitors/page.js.
- Source planning: contracts.mjs, recipe-source.mjs, automatic.mjs and
  adapters/vinted-source.mjs under worker/monitors/src.
- Tick orchestration and redaction: worker/monitors/src/tick.mjs.
- Authenticated hosted API: supabase/functions/monitor-service/index.ts.
- Append-only database change:
  20261203224005_monitor_tick_observability.sql.
- Camera policy and matching: catalog/camera-market.json,
  engine/camera-economics.mjs and camera-presets.mjs.
- Browser cache generation: 20261203-monitor-comparison-staging.

Apply the additive telemetry migration before deploying the new Edge Function,
including all its relative dependencies. Keep the existing gateway JWT setting:
the handler authenticates user sessions and the private operator token itself.
Run the exact isolated experiment only after that deployment; the older worker
does not understand its new recipe field.

Restart through the existing owned catalogue check and 12-hour trial-start
operation. The long-pause rule rebuilds silent baselines and clears stale pending
deliveries without deleting history or changing notification preferences. A
refusal, cooldown, manual pause or disconnected state must not be cleared merely
to keep the experiment running.

## Live deployment checkpoint

On 3 December the additive telemetry migration was applied to the isolated
staging database as 20261203225035_monitor_tick_observability (the CLI source
file is 20261203224005_monitor_tick_observability.sql), and monitor-service v25
became ACTIVE at 22:50:41 UTC. All 21 returned deployed source/dependency files
match the submitted checkout exactly; the source download omits deno.json. The
owned catalogue check returned HTTP 200 at 22:51:00 using the ordinary public
session path. The new 12-hour trial started at 22:51:24 UTC on 3 December and is
bounded to 10:51:24 UTC on 4 December. Both new experiments are enabled with
notifications off. These timestamps establish activation; subsequent scheduled
checks, complete silent baselines, source renewal and UI publication require
separate observation.

### CPU termination found during the longer test

The 22:57 scheduled invocation returned HTTP 546. Platform metadata for v25
records CPUTime termination at 22:57:05.001 UTC, with 2,066 ms CPU and about
19.85 MB total memory. It had committed some monitor work before termination.
The durable start remains unfinished; the application cannot record its own
finish after being killed. The global lease expired normally, and a 23:01
scheduled invocation completed before collection was paused for the fix.
The connection then retained 26 successful commits and zero source errors.
The zero source-error counter did not describe this platform failure.

Evidence is retained in [CPU incident](CPU_INCIDENT_2026-12-03.json) and
[initial comparison](INITIAL_COMPARISON_EVIDENCE_2026-12-03.json). The initial
isolated £100–£200 window held 28 recognised matches versus four shared matches:
four common and 24 isolated-only. All were warm-up rows, not post-baseline
new-listing detections. Different scan times and source windows prevent a
measured recall or speed claim.

Supabase documents a two-second active-CPU limit accumulated per isolate,
separate from asynchronous I/O and wall-clock duration:
[runtime limits](https://supabase.com/docs/guides/functions/limits) and
[limit troubleshooting](https://supabase.com/kb/troubleshooting/edge-function-limits).

The narrow fix compiles the immutable camera catalogue's alias, exclusion,
family, defect and working-condition patterns once. Matching uses the
classification computed by the assessment once, preserving the same evidence
and economic decisions. No caller can supply a trusted classification, and
there is no cross-listing cache or reduction of request/claim limits.

The reproducible synthetic benchmark is scripts/monitors-cpu-check.mjs; its
baseline is commit 26ead1485371480787f478fe82d620e5b2787046. Results are in
[CPU measurements](CPU_CHECK_2026-12-03.json). Three fresh processes per workload,
each with five batches, produced identical canonical outputs for all four
workloads (120 batches across both versions).

| Full automatic-scan simulation | Before | After |
| --- | ---: | ---: |
| Median warm batch CPU | 1,559.6 ms | 118.9 ms |
| Median import plus first-batch CPU | 1,683.6 ms | 185.2 ms |
| Median import plus five batches | 7,933 ms | 704 ms |

The warm full-scan reduction was approximately 13.1 times. These are local Node
process CPU measurements, not a hosted-runtime guarantee. A deterministic
regression also verifies repeated camera matching does not dynamically rebuild
the fixed catalogue patterns or change decisions; it avoids a machine-dependent
timing threshold. Legacy free-text matching still constructs its own patterns.

Monitor-service v26 became ACTIVE at 23:08:24 UTC, with all 21 returned deployed
source/dependency files matching the submitted checkout. The same trial resumed
at 23:08:41.471262 UTC with its 26 checks, baselines and exact original start/end
timestamps preserved. Only auto_enabled changed, guarded by the previously read
row version, owner, exact trial window, verified public-source state, ready
search, unexpired session/trial and elapsed retry fields.

This bounded operator resume deliberately did not call the legacy
monitor_connection_automatic(true), which clears trial timestamps and retry
state, or monitor_trial_start, which resets the trial and counters. The
short-lived xmin comparison refused any intervening row update; a zero-row
result would have required inspection rather than a refreshed automatic retry.
[PostgreSQL row-version semantics](https://www.postgresql.org/docs/current/ddl-system-columns.html)
and [concurrent-update predicate checks](https://www.postgresql.org/docs/current/transaction-iso.html)
describe this guard. It is not a durable application revision.

The v25 unfinished record remains historical incident evidence. Further v26
scheduled cycles and platform shutdown logs must establish live stability; a
single successful resumed request is insufficient.

## Validation and remaining acceptance evidence

Focused tests exercise exact source bounds, cache isolation, crowded pages,
budget exhaustion, error/cleanup paths, redaction, database permissions,
retention, the £300 boundary and ambiguous non-camera titles. Browser regression
coverage includes the source mode through URL/keyword editing, duplication,
export/restore and server-derived profit-floor text.

The execution container lacks a usable Chromium binary, so local browser launch
failed before loading the application. Local checks passed all 208 monitor tests,
the four monitor database suites (including 53 new telemetry database cases),
asset/isolation checks and the site build. The performance follow-up also passed
the 120-batch, four-workload output comparison described above. The release must
pass the existing GitHub Chromium/WebKit CI on its current head before merge.
Live deployment and trial observations are recorded separately from synthetic
test results.

Before treating the product as ready for buying decisions, establish:

- Stable source operation across renewed sessions and repeated bounded trials,
  with all scheduler failures visible.
- Useful camera/kit precision and an understood source-coverage tradeoff.
- Current exact-configuration resale evidence and complete acquisition/sale
  costs. None of the six newly retained sold-page observations independently
  approves a valuation.
- Physical-device delivery of a genuine new match, distinct from push-provider
  acceptance.
- Paired item-ID/timestamp observations if Discord parity remains a requirement.

Pause collection before a rollback and preserve the trial window, counters,
baselines and incident history. Roll back through a staging PR and deploy a
reviewed worker version; the immediately preceding v25 has a demonstrated CPU
failure and must not be reactivated as a supposedly healthy fallback. Preserve
the additive telemetry table and operational evidence. Resume only after the
replacement passes its checks and the connection remains healthy; never clear a
refusal or backoff for rollback. New experiments can be paused independently.
Production, accounting and buying actions are outside this release.
