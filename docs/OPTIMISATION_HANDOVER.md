# RETRADE optimisation handover — v1.5.60

## 7 December 2026 mobile-cache follow-up

Runtime verification after the successful staging-3 deployment found a legacy
reconciliation read-shape bug: the staging seed writes empty allocation objects,
while Stock purchase-split and bulk-sale guards assumed arrays. Generation
`20261207-mobile-resume-staging-4` uses one read-only membership guard for both
consumers. It accepts the documented empty object and canonical arrays, protects
direct/member references, and blocks unsupported shapes for review. Raw history,
financial values, mappers and the durable pending queue remain unchanged.
The exact source TypeError is reproduced and fixed by the new actual-owner
Node test; existing Stock and sale-selection browser suites cover the shape.
Core is **1,426,585 raw bytes / 385,642 gzip bytes**, within the existing
1,430,000-byte ceiling. The separate missing staging item columns were aligned
at 19:21:32 UTC by `20261207192132_staging_item_partner_columns.sql`, matching
production's nullable definitions and constraint. No financial fields were
removed from app payloads, no business rows were backfilled and production
remained unchanged.

The current resume/cache policy and measured Supabase allocation are recorded
in [the mobile resume release handover](releases/MOBILE_RESUME_CAPACITY_2026-12-07.md).
[PR #122](https://github.com/RETRADE-UK/RETRADE-STAGING/pull/122) completed all
checks and Pages deployment. It bypasses the disposable workspace snapshot
when the current owner's durable or volatile outbox is nonempty or unreadable,
and distinguishes a fetched revision zero from missing metadata for the
existing SQL CAS guard.

The `20261207-mobile-resume-staging-3` follow-up and final checks/deployment are
tracked in [PR #123](https://github.com/RETRADE-UK/RETRADE-STAGING/pull/123).
The revision owner now captures immutable confirmed zero-row
JSON and server month during hydration. Outbox `baseRevisionJson` carries this
proof separately from the existing business merge baseline. Both production
recovery owners use a one-use successful-load context captured before startup
repairs, with owner, session, generation and workspace fences. Counted and
uncounted normalizers retain their existing accounting and persistence rules;
they no longer invalidate a legitimate zero-base edit. Unknown/stale proof
preserves the queue, while changed server data and legacy unmarked entries
retain the conservative stale-write guards.

The read cache now uses lossless-only Format 2. A historical image value that
would require removal makes the snapshot ineligible, and existing Format 1
snapshots are invalidated. This protects edits created both before a cache
read and after restoring one. Cache eviction never removes the durable outbox.
Actual producer-to-cold-start and rebase regressions cover the complete recovery
ordering, rather than only the comparison helper.

The staging-3 core inventory was **1,425,552 raw bytes / 385,334 gzip bytes**.
The approved transfer ceiling increases narrowly from 1,425,000 to 1,430,000
raw bytes for the confirmed-baseline safety helpers; view ownership and all
behavior assertions remain intact. The release handover retains the measured
capacity findings, prior deployed release evidence and validation limits.

Staging browser CI now uses the Playwright container matching locked version
1.62.1. This removes per-job APT installation after two completed regional
mirror download timeouts in PR #123's initial run and its one bounded retry.
All test commands, assertions, deadlines and artifacts are retained. The
workflow correction requires a fresh complete run on its own head. See
[the development workflow](DEVELOPMENT_WORKFLOW.md#staging-browser-ci-environment)
and the release handover for the exact failure evidence and final status links.

The earlier optimisation baseline follows.

Requested scope: clean up live, retain the refined motion, bring staging to the same shared baseline, and park gestures before starting Vinted monitor work. Work was completed in several audit/implementation/verification passes; this is not a claim of eight hours of continuous execution.

## What changed

| Area | Result |
| --- | --- |
| Repository root | 76 files reduced to 10; root JavaScript reduced from 53 files to `app.js` and `sw.js` |
| Source ownership | `src/core`, `src/domain`, `src/platform`, and feature folders for charts, Sales, partners, bundles, cashflow, exports and diagnostics |
| Static assets | Styles, icons and iOS launch images grouped under `assets/` |
| Load/cache lists | One `config/assets.js` contract replaces separate runtime lists; ordered classic-script execution is retained |
| Startup payload | About 69 KB of developer sample data and regression fixtures moved to on-demand files; normal startup no longer parses them |
| Proven redundancy | Removed the shadowed first `duplicateExpense` definition; archived the uncalled v2 statement engine that was still being precached |
| Background work | Partner-form observer scoped to its actual form/page hosts, removing dashboard/body-wide mutation scanning |
| Service worker | Small initial shell, maximum three warming fetches at a time, deduplicated warm requests, optional warming skipped for Save-Data |
| Cold-start update bug | Deferred core now registers the worker even when the browser's `load` event has already fired |
| Offline/upgrade | Scope-relative asset paths, one previous cache generation for open tabs, legacy URL mapping and useful offline retry message |
| Deployment tooling | Allowlist-based `_site/` export excludes inactive code, docs, tests and experiments |
| Maintenance | Reusable syntax/asset/isolation/invariant checks, size inventory, ownership map, working agreement and safe Windows update instructions |

No financial formulas, forecast arithmetic, database schemas or stored user records were changed. Extracted accounting fixture functions retain their original source; their 62 checks pass. Developer preview stays disabled in production and is loaded only after the existing explicit gate.

Folder moves improve maintainability, not frame rate by themselves. The runtime optimisations are the reduced startup parsing, narrower observer and bounded cache work. This pass preserves v1.5.59 chart/forecast timing and brand travel.

## Staging

Staging receives the shared v1.5.60 runtime while retaining `test.retrade-uk.com`, its original isolated Supabase binding and anonymous test-workspace helper. Its binding must load before core evaluation; a failed binding blocks startup rather than falling back to production.

Nine gesture/interaction sources are preserved byte-for-byte in staging's `experiments/gestures/`. The complete former staging tree remains on `archive/gestures-g1-20260922`, pointing to `f83d1013e1e389902b4dd7d3f368b0c36512ea21`. The experiment README records original load order and how to resume deliberately. Gestures are absent from the active manifest, cache list and staging deployment artifact.

Inactive staging-only performance/loading patches are archived with their history. The staging Pages workflow now deploys the generated allowlist, including nested runtime folders. Production keeps its existing branch-based Pages configuration; archives are inactive but may remain directly addressable on that host until hosting is separately switched to the allowlist build.

## Verification

Local checks and the PR workflows cover:

- Complete runtime asset existence/reference/ownership checks, JavaScript syntax and existing production invariants.
- Desktop and mobile layouts; reduced motion; welcome/login travel; rejected credentials and accepted-session/error race; first-login KPI targets.
- Navigation across Stock, Sales, Partners, Costs, Cashflow, Runs, Tax, Data, Returns, Archive, Activity and Search; no blank destination.
- Partner form labels and on-demand statement/export module loading after the moves.
- 62 financial/lifecycle/cashflow/summary fixture checks after their on-demand extraction.
- Dashboard forecast ordering after navigation/resizing; slow data and startup; skeleton grace period; 600-item navigation fixture.
- Staging endpoint selection and failed-binding isolation.
- Worker concurrency, deduplication, Save-Data, lazy assets, scope boundaries, older tabs and offline recovery.
- Actual Chromium upgrade from a previous installed worker through the relocated app to the new worker, followed by an offline cached-core request.

All tests use synthetic data/local or intercepted requests. No production credentials or business data were used. CI results and merge/deployment status are recorded on the corresponding live/staging PRs and the final chat report.

## Remaining limits

The core is still about 1.6 MB uncompressed and uses shared globals. Partner features still contain ordered historical wrapper layers. Removing them without feature-by-feature coverage would risk behaviour. The current production inventory is approximately 1.91 MB of initial JavaScript, 0.52 MB of deferred JavaScript, 0.14 MB on demand, and 0.35 MB CSS; run `npm run audit:size` for exact current figures. These are uncompressed sizes, not transferred gzip sizes or FPS measurements.

Physical Safari/iOS, Android and the user's desktop still need subjective frame-pacing checks. Synthetic browser runs cannot establish universal 60/120 FPS, production-account correctness for every lifecycle, or exhaustive absence of bugs. CPU-heavy rendering can still block a frame; a skeleton timer cannot interrupt synchronous JavaScript.

The next architectural step is a measured feature extraction from the core with explicit inputs and regression coverage, rather than indiscriminate minification or deleting similarly named files. Vinted monitoring and API integration have not been started.

## Local PC and next chat

Read [local checkout update](LOCAL_CHECKOUT_UPDATE.md). A normal fast-forward pull applies the tracked moves/removals. Preserve local commits/edits first; do not use `reset --hard` or a destructive clean. The new `scripts/update-local.ps1` automates backup branch/stash plus fast-forward checks for subsequent updates. Your PC has not been changed remotely.

Start the next work chat against staging and point it to [next feature handover](NEXT_FEATURE_HANDOVER.md). The active product baseline is ready for feature work once the recorded PR checks and deployments have completed.

## References informing the approach

- [web.dev: PWA caching](https://web.dev/learn/pwa/caching) — cache a deliberate asset set; avoid unnecessary storage/downloads.
- [web.dev: prefetching and precaching](https://web.dev/learn/performance/prefetching-prerendering-precaching) — selective warming and Save-Data respect.
- [MDN: JavaScript modules](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Modules) — module scope differs from classic-script globals; conversion needs a planned migration.

## CI follow-up: upgrade-test contract

The initial staging CI and one post-merge run timed out while comparing worker script URLs. Diagnostics showed an old `sw.js?legacy=1` controller alongside a waiting `sw.js` worker: the synthetic setup changed the registration URL, unlike production. The upgrade fixture now retains the same `sw.js` URL across releases and waits for the new build to cache a relocated core asset before requiring an offline fetch. This is a test correction; runtime code is unchanged. Controller-state diagnostics remain available in test logs if an upgrade fails.
