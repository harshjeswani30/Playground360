-- Security lockdown (§48, multi-tenant isolation).
--
-- Every table gets Row-Level Security ENABLED with NO policies. The effect:
--   * service_role (the server's sb_secret_ key) BYPASSES RLS  -> app works.
--   * anon / authenticated (the sb_publishable_ key, or any leaked key, or a
--     direct browser call) match no policy -> they can read and write NOTHING.
--
-- So the only way to touch data is the server, holding the secret key, which
-- runs the app's own capability + tenant-isolation checks first. A leaked
-- publishable key is inert.
do $$
declare
  r record;
begin
  for r in
    select tablename from pg_tables where schemaname = 'public'
  loop
    execute format('alter table public.%I enable row level security', r.tablename);
    -- FORCE so even a table's owner role is subject to RLS; service_role still
    -- bypasses because bypassrls is granted to it, not because it owns the table.
    execute format('alter table public.%I force row level security', r.tablename);
  end loop;
end $$;
