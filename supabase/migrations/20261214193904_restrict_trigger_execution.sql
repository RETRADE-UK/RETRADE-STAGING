-- Transactional migration. Apply only after checking the target and recovery point.
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';

-- Restrict existing zero-argument trigger helpers. The environments have
-- different helper sets. Never change a regular RPC with a similar name.
DO $migration$
DECLARE
  helper text;
  target regprocedure;
  expected regtype;
BEGIN
  FOREACH helper IN ARRAY ARRAY['retrade_bump_sync_clock', 'retrade_guard_item_revision',
                                'set_updated_at', 'update_updated_at', 'rls_auto_enable']
  LOOP
    target := to_regprocedure(format('public.%I()', helper));
    IF target IS NULL THEN
      IF helper IN ('update_updated_at', 'rls_auto_enable') THEN CONTINUE; END IF;
      RAISE EXCEPTION 'Missing required trigger helper %', helper;
    END IF;
    expected := CASE WHEN helper = 'rls_auto_enable' THEN 'event_trigger'::regtype
                     ELSE 'trigger'::regtype END;
    IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = target AND prorettype = expected) THEN
      RAISE EXCEPTION 'Unexpected return type for %', helper;
    END IF;
    EXECUTE format('REVOKE EXECUTE ON FUNCTION public.%I() FROM PUBLIC, anon, authenticated', helper);
    IF helper IN ('retrade_guard_item_revision', 'set_updated_at', 'update_updated_at') THEN
      EXECUTE format('ALTER FUNCTION public.%I() SET search_path = pg_catalog', helper);
    END IF;
    IF has_function_privilege('anon', target, 'EXECUTE')
       OR has_function_privilege('authenticated', target, 'EXECUTE') THEN
      RAISE EXCEPTION 'Inherited EXECUTE remains on %', helper;
    END IF;
  END LOOP;
END
$migration$;
