# Personal searches and eBay price suggestions

Staging development based on RETRADE-STAGING b498de72a458a60993834507a4c0abe6394b796e.
The included migration updates one save function. It does not start a scanner, send a
notification, change an existing recipe or release anything on its own.

## What the owner sees

Opening the page no longer creates four Canon searches. A new signed-in owner
chooses a category example or Custom search. An existing owner can use
**New monitor** or **Edit search**. The top picker groups saved searches and
remembers the last active one on this device. Each search remembers its own
view filters. The three feed tabs and the text query reset when switching.
The guest camera demonstration stays read-only.

A new search starts enabled with a £50 profit target and alerts off.
Automatic monitoring still needs catalogue access and a running connection.
The profit target is an advisory comparison on the listing. The separate
alerts option covers confirmed matches and does not filter them by the
suggested sale price. Existing camera policies keep their current alert logic.

Product templates match a phrase in the title, tolerate common differences
in spacing and reject likely accessory-only listings. A phrase may match a
family, such as iPhone 15 and iPhone 15 Pro. Use a narrower phrase or exclude
a title phrase via a result. Custom search can target accessories and matches
descriptions too. The monitor type changes matching rules, not the Vinted
catalogue category ID. A saved UK catalogue link keeps its own source filters.
Editing matching rules uses the existing revision check and silent first scan.
Switching sales learning on or off and changing only a product target
preserve the current feed, saved finds and queued alerts. Legacy camera
scoring still depends on its threshold and keeps the original restart rule.

## How the suggestion changes

- Each history refresh re-evaluates the current workspace's recorded eBay sales.
  The sales option can be turned off for each monitor. A correction, return
  or expired sale leaves the next calculation. No model is trained across users.
- Inventory matches require a numbered model and a narrowly normalised title.
  Storage, lens, generation and edition remain significant. New stock and
  low or unknown grades do not borrow prices from historic used sales.
  Historic sales cannot always distinguish good from very good.
- Only explicit GBP eBay private and business sale records qualify. Private
  prices use the application's buyer protection calculation. Personal sales,
  bundles, spares, return histories and ambiguous resale cycles are skipped.
- Matching, current camera guide observations can contribute when the guide
  contains dated, identifiable UK sold references. A guide range by itself,
  an expired guide or a body-only floor for a kit cannot supply a sale.
- **Check eBay sold listings** opens a UK sold and completed search. There is
  no automatic query of eBay's restricted Marketplace Insights API. For a
  disclosed sale use **Manage sold prices**, enter the item ID, item price
  excluding postage and buyer protection, and date. The owner checks the
  actual sale and configuration. RETRADE validates the input and deduplicates
  IDs but cannot independently verify an entered transaction.
- Manual records use a local key scoped to environment and account, a digest
  of product and grade, item ID, date and pence. They are removable, limited
  to 100 and excluded after 90 days. Expired records drop out on the next
  write. They do not transfer with search settings. Local browser storage
  is not encrypted. Sales history stays in the existing workspace.
- The calculation considers today and the preceding 89 UTC dates. At least
  three comparable sales must remain within 30% of the original median.
  At least two thirds must survive and the highest retained price may be at
  most 1.5 times the lowest. Otherwise the page withholds the suggestion.
- Estimated profit deducts the asking price, assumed buyer protection
  (5% plus £0.70), £4 inbound delivery, £5 outbound delivery, £1 packaging,
  £10 contingency and assumed selling fees (15% plus £0.40, or fee-free).
  These are planning assumptions. The maximum offer uses the same rounded
  costs. Margin uses the suggested price. No figure changes stock,
  accounting, taxes, purchases or automated buy decisions.

## Staging verification and release order

1. Review on a private staging branch. Run `npm run check`, `npm test`,
   `node tests/monitors/browser.cjs --webkit` and `npm run build`.
   The fast UI checks are `node tests/monitors/personal-browser.cjs` and
   the same command with `--webkit`. Browser fixtures use synthetic data.
2. Apply `20261218115700_monitor_pricing_preferences.sql` on isolated staging
   first. This replaces `monitor_save` without rewriting any existing rows.
   Release the isolated staging monitor service and matching worker modules
   together. Check the staging binding and allowed origins
   `https://test.retrade-uk.com` and `https://retrade-staging.pages.dev`.
   Confirm the service advertises `productSearches` and opening the page
   creates no records. Older services retain their legacy setup behaviour.
3. Ship the matching versioned staging frontend. Verify the locked preview
   with two authorised staging accounts. Check empty setup, existing searches,
   switching, a custom URL, manual references, a refund and the guest view.
   Check one real catalogue cycle and opt-in device delivery separately.
4. Keep production separate. Its shared camera service needs its own
   integration and authorisation review before this flow can go live.
   A frontend rollback must preserve saved searches and account ownership.
