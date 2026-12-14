-- Only the two missing partner fields. Existing terms stay unknown until edited.
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';
ALTER TABLE public.accounts
  ADD COLUMN arrangement_model text
    CONSTRAINT accounts_arrangement_model_check
    CHECK (arrangement_model IS NULL OR arrangement_model IN ('fixed_cost','profit_share')),
  ADD COLUMN payment_timing text
    CONSTRAINT accounts_payment_timing_check
    CHECK (payment_timing IS NULL OR payment_timing IN ('upfront','on_sale'));
NOTIFY pgrst, 'reload schema';
