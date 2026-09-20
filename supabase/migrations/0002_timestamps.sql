-- Prisma used to set updatedAt/createdAt in application code (@updatedAt,
-- @default(now())). supabase-js writes go straight to Postgres, so those
-- defaults must live in the database instead. This backfills them and adds a
-- trigger that bumps updatedAt on every UPDATE — the behaviour the app relied
-- on Prisma for.
do $$
declare
  r record;
begin
  -- Default now() on every updatedAt / createdAt column that lacks one.
  for r in
    select table_name, column_name
    from information_schema.columns
    where table_schema = 'public'
      and column_name in ('updatedAt', 'createdAt')
      and column_default is null
  loop
    execute format('alter table public.%I alter column %I set default now()', r.table_name, r.column_name);
  end loop;
end $$;

-- Generic trigger: keep updatedAt current on UPDATE.
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new."updatedAt" = now();
  return new;
end $$;

do $$
declare
  r record;
begin
  for r in
    select table_name
    from information_schema.columns
    where table_schema = 'public' and column_name = 'updatedAt'
  loop
    execute format('drop trigger if exists set_updated_at on public.%I', r.table_name);
    execute format(
      'create trigger set_updated_at before update on public.%I for each row execute function public.set_updated_at()',
      r.table_name
    );
  end loop;
end $$;
