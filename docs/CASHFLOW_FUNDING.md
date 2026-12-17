# Stock type and cashflow

Select **Stock type** when adding stock or open an individual item and go to **Cost & profit → Stock type**. The setting is reversible and applies to the item's history.

- **Business purchase** includes the purchase, sale, fees and refunds in business figures.
- **Already owned** keeps the original cost for item margins and removes the assumed stock payment from cash, capital and purchase expenses. Parts, receipts and fees keep their business treatment.
- **Personal sale** keeps the original cost, parts, listing, sale and refund history on the item. It excludes these movements from business cash, capital, profit and business reports. Find the item in Stock or search, then use the normal sale and return actions. The Sales month view shows private activity under **Personal sales**. An independently entered manual expense or bank adjustment remains separate.

A private sale needs no partner or deferred payment. The latest `acquisition_funding` entry in item history controls the setting. Accounts, recorded payments and shared purchases take precedence. Separate items from business bundles and verified groups before changing their type. Notes never classify an item. A duplicate retains the personal type without inheriting the original history. The stock workbook can specify **Stock type** on new rows. Updating existing items from a workbook preserves their saved type.

The current ledger uses UK calendar days. **More cash details → Future entries** keeps later dates available for inspection. A dated statement still uses its selected reporting interval. Undated payments retain the existing review behaviour.

## Correct one confirmed acquisition

For a maintenance correction, bind the reviewed owner, item ID, revision, original cost, exact note and UK date privately. The query below only applies to a never-sold, individually listed item with empty history. Use the normal editor for a record with history. Existing triggers increment the item revision and the workspace clock. A retry at the old revision changes zero rows.

```sql
UPDATE public.items AS i
SET refresh_history = to_jsonb(jsonb_build_array(jsonb_build_object(
  'type', 'acquisition_funding', 'source', 'already_owned', 'date', $6::date
))::text)
WHERE i.user_id = $1::uuid AND i.id = $2 AND i.revision = $3
  AND i.cost_price = $4 AND i.notes = $5 AND i.refresh_history IS NULL
  AND i.state = 'listed' AND i.date_sold IS NULL AND i.resale_date_sold IS NULL
  AND i.scrapped_at IS NULL AND i.account_id IS NULL
  AND i.purchase_paid_date IS NULL AND i.purchase_group_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM public.item_returns r
                  WHERE r.user_id = i.user_id AND r.item_id = i.id)
RETURNING i.revision, i.cost_price, i.refresh_history;
```

Verify the returned cost against the reviewed price, confirm the new revision and check the item through the mapper. A reversal in the editor appends a business purchase decision and retains both entries. No manual cash adjustment or change to the opening balance is needed.

## Reclassify a confirmed personal listing

For a reviewed existing possession, bind the same first six parameters as above and the exact previous history string as the seventh. Confirm the last decision is `already_owned`, the item has no settlement or other business links, and the deployed client understands `personal_sale`. Append the decision without rewriting the price, fee or other history. Verify that one row changed, read it back, and check it with the current mapper.

```sql
UPDATE public.items AS i
SET refresh_history = to_jsonb(((i.refresh_history #>> '{}')::jsonb ||
  jsonb_build_array(jsonb_build_object('type', 'acquisition_funding',
    'source', 'personal_sale', 'date', $6::date)))::text)
WHERE i.user_id = $1::uuid AND i.id = $2 AND i.revision = $3
  AND i.cost_price = $4 AND i.notes = $5 AND i.refresh_history = to_jsonb($7::text)
  AND (i.refresh_history #>> '{}')::jsonb -> -1 ->> 'source' = 'already_owned'
  AND i.state = 'listed' AND i.date_sold IS NULL AND i.resale_date_sold IS NULL
  AND i.scrapped_at IS NULL AND i.account_id IS NULL
  AND i.purchase_paid_date IS NULL AND i.purchase_group_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM public.item_returns r
                  WHERE r.user_id = i.user_id AND r.item_id = i.id)
  AND NOT EXISTS (SELECT 1 FROM public.job_lot_items j
                  WHERE j.user_id = i.user_id AND j.item_id = i.id)
RETURNING i.revision, i.cost_price, i.listing_fee, i.refresh_history;
```
