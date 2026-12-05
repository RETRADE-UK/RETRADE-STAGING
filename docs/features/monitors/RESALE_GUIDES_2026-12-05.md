# Resale estimates on monitor listings

## User-visible behaviour

Finds shows an estimated resale range, profit range, sales margin and a simple
opportunity label. The figures are conditional forecasts from a dated guide and
explicit cost allowances. They are separate from the collector's saved match
decision and never turn an unverified listing into an approved profit alert.

A device-local **Selling cost assumption** selector switches between a 15%
plus £0.40 selling-fee allowance and zero selling fees. Both scenarios deduct
buyer protection at an assumed 5% plus £0.70, £4 inbound delivery, £5 outbound
delivery, £1 packaging and a £10 contingency. These are planning allowances,
not an assertion about an account's actual marketplace fee schedule. The zero
fee scenario is conditional on the sale qualifying. The choice is scoped to
the account and environment and does not modify collection or notifications.

The breakdown exposes all assumptions, model/kit basis, guide date, evidence
confidence and individual sold-page references. Selling promotion, repairs,
replacement accessories and other costs are explicitly assumed zero. Figures
are before income tax. Known defects, missing battery/charger, language
variants and requests to read the description suppress numerical profits.
Missing descriptions alone retain an explicitly conditional working-camera
estimate for ordinary good-condition listings; a satisfactory-condition listing
without details needs review before profit is shown. Unknown models or unsupported
configurations remain visible without invented values.

## Calculations and labels

Profit is resale revenue minus the acquisition, preparation and exit costs.
The displayed resale amount assumes postage is included in the item price;
there is no extra postage receipt. Margin is profit divided by resale revenue,
not return on the purchase price. Each end of the range has its own rounded
selling-fee amount. Grades compare the conservative lower-end amount and raw
margin ratio before display rounding.

| Label | Rule at the lower resale estimate |
| --- | --- |
| Potential big bargain | At least £50 profit and 30% sales margin |
| Potential decent flip | At least £25 profit and 15% sales margin |
| Small margin | Positive profit below those thresholds |
| Risk of loss | Lower end is zero/negative, upper end positive |
| Likely loss | Upper end is zero/negative |
| Needs review | Limited price evidence; conditional figures may still show |

Above £300 acquisition capital, either positive deal label additionally needs
at least £100 lower-end profit. The existing £500 acquisition cap includes the
estimated buyer costs. These are product defaults, not promised outcomes.

## Evidence and coverage

`worker/monitors/src/catalog/camera-resale-guides.json` contains seven initial
camera/configuration guides: Canon 700D with 18–55mm, M50 Mark II with 15–45mm,
Nikon D3300/D3400/D5300 with 18–55mm, Sony A6000 body and RX100 III. The source
records retain exact dated eBay UK item URLs, displayed item amounts excluding
separately shown buyer protection, seller type and condition/kit qualifications.
Ranges are conservative editorial judgments, not statistical intervals.

The 700D, D3400, D5300 and RX100 III guides have multiple observations.
D3300, A6000 and M50 II have limited evidence and cannot receive a positive
bargain grade. Dealer warranties, shutter counts and kit differences remain
visible in the source notes. Accepted offers with unknown amounts, relisted
records and dealer asking prices were excluded. A proposed 700D body guide was
discarded after its only price reference displayed inconsistent amounts across
delivery/VAT contexts; no price was inferred from that discrepancy.

The exact model and supported lens configuration must match. An unspecified
lens configuration or multi-lens bundle can use a separately supported body-only
guide, explicitly labelled as a body-only value floor with extra lenses unvalued.
No kit-value subtraction is used to manufacture a body value. Original M50 and
M50 Mark II have distinct classifier aliases; the original M50 has no seeded
guide. The classifier recognises 15–45mm kits and separates mixed/multiple lenses
from a single kit. These recognition improvements follow the existing search
rules; no profitability gate, new collector or recipe/preference write is added.

Guides expire after 30 days or their stated validity date, whichever comes
first. Every supplied comparable must also satisfy the existing 90-day evidence
window. One invalid/expired source makes that candidate guide unavailable until
reviewed; an older comparable can therefore shorten effective guide validity.
The public expiry timestamp is the earliest of all three boundaries. The UI
independently hides stale figures in an already-open tab, including when its
existing refresh fails or remains pending. Unknown or expired values do not
remove the listing from Finds or stop ordinary match alerts.

## Ownership and integration

- `worker/monitors/src/engine/resale-guide.mjs` owns the public advisory contract,
  evidence checks and conditional scenarios. It reuses the established
  `assessCameraOpportunity` arithmetic with explicitly provisional valuations
  and unverified cost profiles. It cannot approve a profit alert.
- `supabase/functions/monitor-service/index.ts` adds `row.resaleGuide` to shared
  history after the existing public-field projection, and to authenticated
  personal history/feed reads after ownership and current-rule checks. It does
  not persist these computed values or return private owner costs in shared data.
- Shared push projection and dispatch remain on their existing lightweight
  path; valuation runs only for requested history/feed responses.
- `src/features/monitors/page.js` owns the visible card, accessible breakdown,
  scenario selector and owner/environment-scoped device preference.
- `assets/styles/monitors.css` keeps the information inside the existing listing
  layout at desktop and mobile widths.

No database migration, purchased-stock change, production deployment, seller
contact, purchase or notification-consent change is required. The original
service authentication and staging binding remain. Worker/catalogue files are
server-only and are absent from the public asset allowlist.

Cache generation: `20261205-resale-guides-staging`. Script ownership and ordering
are unchanged. An older backend response uses the existing review presentation;
the service may be updated before the static UI without a compatibility break.

## Verification and release

The targeted unit cases cover integer fees, profit versus sales margin, both
fee scenarios, raw grade boundaries, £300/£500 capital boundaries, negative and
zero outcomes, variants/kits, body-only floors, condition blocks, stale/future
and unsafe evidence, public-field isolation and unchanged input records.
Handler tests check both shared and personal histories, no private-data leakage,
no source/notification calls and expiry on a later read.

`tests/monitors/resale-browser.cjs` is part of the existing demo suite, exercised
by Chromium and WebKit CI. It covers visible values, scenario changes without
requests, account-scoped preference, filter drafts, polling/open disclosures,
invalid/stale/faulty cards, safe links and mobile layout. Screenshots are captured
by the existing `monitor-ui-review` artifact. No physical iPhone performance or
notification receipt is claimed by these synthetic tests.

Release requires the repository's existing safety/browser/compatibility gates
on the PR head, then the actual merge's Pages deployment, and deployment/source
verification of the staging monitor service. Record final IDs and live evidence
in the PR after the corresponding operations succeed. No gates are relaxed.

Rollback: revert the feature PR through the normal workflow and redeploy the
previous monitor-service source. No database rollback or business-data repair
is involved.
