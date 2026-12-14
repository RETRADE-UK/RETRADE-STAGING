# Supabase migration history

This directory is intentionally flat. Supabase discovers migration files here by their timestamped filenames.

The numbered Stage 1 and Stage 2 files are production history. Once applied, they must not be moved, renamed, edited or grouped into subfolders. Add every future database change as a new migration that supersedes earlier behaviour.

Some early files are read-only audit or verification steps. They remain here because removing an existing migration can make local and remote migration histories disagree.

`20261101214612_items_purchase_paid_date.sql` was applied through the Supabase migration tool on 1 November 2026: staging version `20261101214612`, live version `20261101215448`. Both recorded migrations contain the same additive SQL. It adds a nullable `date` column without a default or backfill. Deploy the schema before the application version that writes this field. Read-only verification:

```sql
SELECT column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'items'
  AND column_name = 'purchase_paid_date';
```

`20260928222715_purchase_groups.sql` is the existing staging purchase-identity
migration, promoted to live on 20 November 2026. Both environments were verified
to expose nullable text `purchase_group_id` / `purchase_group_name` and nullable
date `purchase_paid_date`. This additive migration does not backfill or alter
business rows or RLS policies. Purchase identity is protected by the existing
item ownership and revision controls; cloud sync must report a missing identity
column instead of silently dropping it.

`20261207192132_staging_item_partner_columns.sql` was applied to staging only
on 7 December 2026 at 19:21 UTC. The existing staging item writer emitted
`arrangement_model_override` and `partner_agreed_amount`, but those columns were
absent, causing `PATCH /items` to fail with PostgREST `PGRST204`. The migration
matches the already-existing production definitions: nullable `text` and
nullable unconstrained `numeric`, with no default or backfill, plus the same
validated `fixed_cost` / `profit_share` override constraint. It reloads the
PostgREST schema cache. Production required no migration and was not changed.

The file was created with Supabase CLI 3.5.0 `migration new`, then aligned to the
version returned by the hosted migration history before publication. Pre/post
verification retained 3,153 items, 364 parts, 728 returns and 26 reconciliations;
the item RLS flag, policy definitions and trigger definitions were unchanged.
The writer's strict schema and conditional-revision guards remain in force.
Rollback must preserve newly saved field values; do not drop these columns to
roll back a client release.

```sql
SELECT column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'items'
  AND column_name IN ('arrangement_model_override', 'partner_agreed_amount');

SELECT pg_get_constraintdef(oid), convalidated
FROM pg_constraint
WHERE conrelid = 'public.items'::regclass
  AND conname = 'items_arrangement_model_override_check';
```

## Partner account terms on staging

`20261214193610_staging_account_partner_columns.sql` adds the nullable
account terms without inferring payments or changing prior records. The
production fields already exist. Do not replay this staging migration on live.
Rollback the client independently, keeping the fields and any new values.

Run `node tests/db/account-terms.cjs` for the isolated policy and DDL test.
For hosted verification, check that both rules are validated and the fields
are nullable text without defaults.

```sql
SELECT column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'accounts'
  AND column_name IN ('arrangement_model','payment_timing');

SELECT conname, convalidated, pg_get_constraintdef(oid)
FROM pg_constraint WHERE conrelid = 'public.accounts'::regclass
  AND conname IN ('accounts_arrangement_model_check','accounts_payment_timing_check');
```
