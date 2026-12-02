# Clear financial report pack

## Purpose and entrypoints

The Reports & tax workspace gives a user one reporting period and three views:
Universal Credit, HMRC and general Profit & Loss. The UC view opens first and
shows income, costs by category, business miles and paid tax/NI/pension inputs.
A shared download chooser produces one workbook with the same report sheets,
or PDF/CSV sections. Monthly, annual and selected-range financial workbooks also
include the report pack while preserving their existing transaction sheets.
The legacy April–March calendar comparison is labelled with its own dates.
Stock inventory exports are unchanged.

## Calculation ownership

- `src/domain/accounting-engine.js`: `_buildPeriodReport` retains the dated
  cash-basis rules; `_buildReportPack` adds presentation categories, grouped form
  boxes, P&L and reconciliation without changing or persisting a business record.
- `src/domain/report-engine.js`: captured-snapshot CSV/Excel output and reusable
  named-sheet append helper for existing financial workbooks.
- `src/features/exports/documents.js`: branded, paginated PDF sections from the
  same captured report pack.
- `src/views/tax.js` and `assets/styles/tax.css`: tabs, clear entry values, dates,
  full-tax-year action, category notes and record review names.
- `src/core/application.js`: session-only controls, snapshot chooser dispatch and
  the matching pending-state presentation.

## Three different purposes

UC uses one exact assessment period. Amounts are receipts and allowable costs
paid during those dates, subject to its own rules. Users enter business miles;
the calculated mileage allowance must not be entered as another expense. The
working result is not a benefit award. Tax, National Insurance and pension
inputs refer to actual eligible payments during the period, not estimated bills.

HMRC working figures use cash basis and the selected dates. Self Assessment
normally needs 6 April through 5 April. Each form-box table groups all costs
sharing a box. The currently published 2025/26 SA103S/SA103F references must be
checked against the return year, and bookkeeping profit precedes other tax
adjustments. Negative net results are shown as losses, not silently zeroed.

General P&L matches stock costs to items sold. It includes recorded overheads
and stock write-offs, while unsold stock remains inventory. Its conventional
gross profit precedes selling costs; the Sales card's gross profit follows item
selling costs. Both reach the same management net profit for identical dates.

## Categories and safeguards

Presentation maps recorded software to office/software; promotion fees to
advertising; and parts explicitly named Return postage to postal costs. These
are equal-and-opposite reclassifications. Bundled marketplace selling and listing
charges are reported as other business expenses for HMRC; promotion remains
advertising and separately recorded bank/payment charges retain their financial
category. The invoice classification judgement is stated in the notes. Annual
filing views and older tax summaries reuse these same categories. Signed refunds
remain signed. All
category totals and each bridge must reconcile to the existing dated engine.
Invalid ranges or an unexplained difference block pack export. A range longer
than one assessment period exports an explanatory UC sheet, rather than
presenting an annual total as reportable monthly earnings.

Purchase-date fallbacks and estimated listing charges remain visible, with
readable item names and no invented evidence. Report rendering and downloads do
not set payment dates, create transactions, mark expenses paid, submit returns,
or contact the production database in synthetic tests.

## Verification

Run `npm run check`, `npm test`, and `npm run build`. The financial browser
regressions use synthetic records and real downloads. The report-pack suite is
also in WebKit compatibility CI. Manual review should cover 320/390px mobile,
desktop tabs, long categories, negative amounts, exact date changes, UC date
confirmation, grouped HMRC boxes, and all three export formats. Any live-data
replay is kept outside the repository; never commit user records or reports.

## Official references checked 2 December 2026

- UC expenses, eligible payments and mileage entry:
  https://www.gov.uk/government/publications/universal-credit-for-the-self-employed/business-expenses-you-can-report-to-universal-credit-if-you-are-self-employed
- HMRC cash-basis income and expenses:
  https://www.gov.uk/simpler-income-tax-cash-basis/income-and-expenses-under-cash-basis
- HMRC simplified vehicle expenses, including the 2026/27 rate:
  https://www.gov.uk/simpler-income-tax-simplified-expenses/vehicles
- Published short and full self-employment forms:
  https://www.gov.uk/government/publications/self-assessment-self-employment-short-sa103s
  https://www.gov.uk/government/publications/self-assessment-self-employment-full-sa103f

UC's car/van rate and monthly threshold differ from HMRC's rate and annual
threshold. Do not make the two mileage calculations identical to force the
results to match.
