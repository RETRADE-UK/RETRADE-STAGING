SELECT p.proname, p.prorettype::regtype::text AS kind, p.proconfig,
  has_function_privilege('anon',p.oid,'EXECUTE') AS anon_exec,
  has_function_privilege('authenticated',p.oid,'EXECUTE') AS user_exec,
  md5(p.prosrc) AS body_hash
FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.pronargs=0
  AND p.proname IN ('retrade_bump_sync_clock','retrade_guard_item_revision',
    'set_updated_at','update_updated_at','rls_auto_enable')
ORDER BY p.proname;
