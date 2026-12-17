-- v1.0.14: Realtime auth timing fix (client) + explicit grants/policies.
--
-- Root cause on device: the Supabase access token lives in AsyncStorage. A
-- channel created and `.subscribe()`d before the token is restored joins the
-- Realtime server WITHOUT an access_token, so RLS is never evaluated for that
-- subscriber and `postgres_changes` events are silently dropped (no error).
-- The app now awaits `supabase.auth.getSession()` and calls
-- `supabase.realtime.setAuth(access_token)` before creating every channel.
--
-- This migration makes the database side explicit and idempotent: the tables
-- in the `supabase_realtime` publication must be readable by `authenticated`
-- (otherwise Realtime cannot evaluate RLS against the subscriber's token) and
-- the policies that gate `rides` / `messages` are re-asserted.
--
-- Safe to re-run on an existing project.

-- 1. Realtime publication ------------------------------------------------
-- `alter publication ... add table` errors if the table is already a member,
-- so guard each one.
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
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages'
  ) then
    alter publication supabase_realtime add table public.messages;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'drivers_live'
  ) then
    alter publication supabase_realtime add table public.drivers_live;
  end if;
end
$$;

-- DELETE events need the old row columns for filters/RLS to work; UPDATE
-- events are filtered on the new row. FULL also makes `payload.old` useful.
alter table public.rides replica identity full;
alter table public.messages replica identity full;
alter table public.drivers_live replica identity full;

-- 2. Grants ---------------------------------------------------------------
-- Supabase's default privileges normally cover these, but a project whose
-- grants drifted (or a table created by a restricted role) would make RLS
-- return zero rows for `authenticated` and drop every realtime event.
grant usage on schema public to authenticated;

grant select on public.rides to authenticated;
grant select on public.messages to authenticated;
grant select on public.drivers_live to authenticated;
grant select on public.profiles to authenticated;
grant select on public.driver_profiles to authenticated;

grant insert, update on public.messages to authenticated;
grant insert, update on public.rides to authenticated;
grant insert, update, delete on public.drivers_live to authenticated;

-- 3. Row level security ---------------------------------------------------
alter table public.rides enable row level security;
alter table public.messages enable row level security;
alter table public.drivers_live enable row level security;
alter table public.profiles enable row level security;
alter table public.driver_profiles enable row level security;

-- 4. rides policies -------------------------------------------------------
-- Participants always read their ride; any signed-in driver reads the open
-- pending pool (that is what powers the incoming-request popup).
drop policy if exists "participants and drivers read rides" on public.rides;
drop policy if exists "participants and online drivers read rides" on public.rides;
create policy "participants and online drivers read rides" on public.rides
  for select to authenticated
  using (
    customer_id = auth.uid()
    or driver_id = auth.uid()
    or (
      status = 'pending'
      and driver_id is null
      and exists (
        select 1 from public.profiles p
        where p.id = auth.uid() and p.role = 'driver'
      )
    )
  );

-- Customer/driver update their ride; an online driver may accept an
-- unassigned pending ride (transition trigger enforces the state machine).
drop policy if exists "customer cancels or driver updates ride" on public.rides;
drop policy if exists "participants and online drivers update rides" on public.rides;
create policy "participants and online drivers update rides" on public.rides
  for update to authenticated
  using (
    customer_id = auth.uid()
    or driver_id = auth.uid()
    or (
      status = 'pending'
      and driver_id is null
      and exists (
        select 1 from public.profiles p
        join public.driver_profiles d on d.user_id = p.id
        where p.id = auth.uid() and p.role = 'driver' and d.is_online
      )
    )
  )
  with check (
    customer_id = auth.uid()
    or driver_id = auth.uid()
    or (
      status = 'pending'
      and driver_id is null
      and exists (
        select 1 from public.profiles p
        join public.driver_profiles d on d.user_id = p.id
        where p.id = auth.uid() and p.role = 'driver' and d.is_online
      )
    )
  );

-- 5. messages policies ----------------------------------------------------
-- Both ride participants (customer + assigned driver) can read and send; a
-- driver chatting on an unassigned pending request can too.
drop policy if exists "participants read messages" on public.messages;
create policy "participants read messages" on public.messages
  for select to authenticated
  using (public.is_ride_participant(ride_id));

drop policy if exists "participants send messages" on public.messages;
create policy "participants send messages" on public.messages
  for insert to authenticated
  with check (sender_id = auth.uid() and public.is_ride_participant(ride_id));

-- 6. Live driver rows -----------------------------------------------------
drop policy if exists "read live drivers" on public.drivers_live;
create policy "read live drivers" on public.drivers_live
  for select to authenticated using (true);

drop policy if exists "driver owns live row" on public.drivers_live;
create policy "driver owns live row" on public.drivers_live
  for all to authenticated
  using (driver_id = auth.uid())
  with check (driver_id = auth.uid());

notify pgrst, 'reload schema';
