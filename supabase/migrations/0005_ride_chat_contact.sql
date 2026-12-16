-- Ride chat contact header (v1.0.10)
-- The ride chat header shows the other participant's name, phone, avatar,
-- approximate city and (for drivers) car details. Ride participants already
-- read these tables through the permissive SELECT policies created in
-- 0001_init.sql; this migration re-asserts those policies idempotently so a
-- deployed project whose policies drifted keeps working for authenticated
-- users. No new tables or columns are needed.

alter table public.profiles enable row level security;
alter table public.driver_profiles enable row level security;
alter table public.drivers_live enable row level security;

drop policy if exists "authenticated read profiles" on public.profiles;
create policy "authenticated read profiles" on public.profiles
  for select to authenticated using (true);

drop policy if exists "read driver profiles" on public.driver_profiles;
create policy "read driver profiles" on public.driver_profiles
  for select to authenticated using (true);

drop policy if exists "read live drivers" on public.drivers_live;
create policy "read live drivers" on public.drivers_live
  for select to authenticated using (true);

-- The contact header listens to the ride status and the driver's live row, so
-- make sure both tables are published for Realtime (no-op if already added).
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'rides'
  ) then
    alter publication supabase_realtime add table public.rides;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'drivers_live'
  ) then
    alter publication supabase_realtime add table public.drivers_live;
  end if;
end
$$;
