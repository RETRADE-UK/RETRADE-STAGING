-- Staging schema alignment for fields already emitted by its item writer.
-- Production already has these nullable definitions and the same constraint.
-- No defaults, backfill, data rewrite, ownership or policy changes.
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';

ALTER TABLE public.items
  ADD COLUMN arrangement_model_override text,
  ADD COLUMN partner_agreed_amount numeric,
  ADD CONSTRAINT items_arrangement_model_override_check
    CHECK (
      arrangement_model_override IS NULL
      OR arrangement_model_override = ANY (
        ARRAY['fixed_cost'::text, 'profit_share'::text]
      )
    );

NOTIFY pgrst, 'reload schema';
