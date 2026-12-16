-- MapMate 016 (16 Dec 2026): the internal helpers (mapmate__*) are no longer callable from the browser. Only MapMate's own
-- functions use them. Before this, some of them (for example mapmate__session) could be called directly with the public key.
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'mapmate\_\_%' loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;
