-- Timestamp columns must be timezone-aware for supabase-js.
--
-- Prisma mapped `DateTime` to `timestamp without time zone` (see 0001_init) and
-- the Prisma client did the UTC<->local conversion itself. supabase-js talks to
-- PostgREST directly, which returns a naive `timestamp` column as a string with
-- no zone (e.g. "2026-09-20T23:57:00"). `new Date("...")` on a zone-less string
-- parses it as *local* time, so on any server not running in UTC every stored
-- UTC instant is read back shifted by the local offset — and expiry checks
-- ("is this invitation / token / session in the past?") silently go wrong.
--
-- The fix is to make the columns `timestamptz`. The existing values were all
-- written as UTC (the app inserts `new Date().toISOString()`, and the Postgres
-- session runs in UTC), so they are reinterpreted with `AT TIME ZONE 'UTC'`,
-- which preserves the exact instants. PostgREST then emits ISO-8601 with a zone
-- and `new Date()` round-trips correctly.
do $$
declare
  r record;
begin
  for r in
    select table_name, column_name
    from information_schema.columns
    where table_schema = 'public'
      and data_type = 'timestamp without time zone'
  loop
    execute format(
      'alter table public.%I alter column %I type timestamptz using %I at time zone ''UTC''',
      r.table_name, r.column_name, r.column_name
    );
  end loop;
end $$;
