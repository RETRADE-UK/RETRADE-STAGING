-- Isolated PostgreSQL fixture only. Install the reviewed functions first.
-- Run inside an open test transaction after the migration and roll it back.
DO $check$
DECLARE helper record;
BEGIN
  FOR helper IN SELECT oid, proname, proconfig FROM pg_proc
      WHERE pronamespace = 'public'::regnamespace AND pronargs = 0 AND proname IN
        ('retrade_bump_sync_clock','retrade_guard_item_revision','set_updated_at',
         'update_updated_at','rls_auto_enable')
  LOOP
    IF has_function_privilege('anon',helper.oid,'EXECUTE')
      OR has_function_privilege('authenticated',helper.oid,'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected client grant on %', helper.proname;
    END IF;
    IF helper.proname IN ('retrade_guard_item_revision','set_updated_at','update_updated_at')
       AND NOT coalesce(helper.proconfig @> ARRAY['search_path=pg_catalog'], false) THEN
      RAISE EXCEPTION 'Unpinned search path on %', helper.proname;
    END IF;
  END LOOP;
END
$check$;

CREATE TABLE public.retrade_sync_clock(user_id uuid PRIMARY KEY, revision bigint, updated_at timestamptz);
CREATE TABLE public.test_stock(id text PRIMARY KEY, user_id uuid, revision bigint,
  client_base_revision bigint, updated_at timestamptz);
CREATE TRIGGER guard BEFORE UPDATE ON public.test_stock FOR EACH ROW
  EXECUTE FUNCTION public.retrade_guard_item_revision();
CREATE TRIGGER stamp BEFORE INSERT OR UPDATE ON public.test_stock FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER tick AFTER INSERT OR UPDATE OR DELETE ON public.test_stock FOR EACH ROW
  EXECUTE FUNCTION public.retrade_bump_sync_clock();
GRANT SELECT, INSERT, UPDATE, DELETE ON public.test_stock TO authenticated;
SET LOCAL ROLE authenticated;
INSERT INTO public.test_stock VALUES ('fixture', '00000000-0000-4000-8000-000000000001', 0);
UPDATE public.test_stock SET client_base_revision=0;
DO $check$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.test_stock WHERE revision=1
       AND client_base_revision IS NULL AND updated_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Revision or timestamp failed';
  END IF;
  BEGIN
    UPDATE public.test_stock SET client_base_revision=0;
    RAISE EXCEPTION 'Stale revision was accepted';
  EXCEPTION WHEN serialization_failure THEN
    IF SQLERRM NOT LIKE 'RETRADE_REVISION_CONFLICT%' THEN RAISE; END IF;
  END;
END
$check$;
DELETE FROM public.test_stock;
RESET ROLE;
DO $check$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.retrade_sync_clock WHERE revision=3) THEN
    RAISE EXCEPTION 'Unexpected sync clock';
  END IF;
END
$check$;
