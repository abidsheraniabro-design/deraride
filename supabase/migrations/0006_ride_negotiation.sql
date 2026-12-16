-- v1.0.11: two-way pickup/drop with cities, negotiable (text-only) drops,
-- per-driver Hide/Skip, and pending-ride chat for drivers.
--
-- Safe to run on an existing project; all statements are idempotent.

-- 1. Ride fields ------------------------------------------------------------
alter table public.rides add column if not exists pickup_city text;
alter table public.rides add column if not exists drop_city text;
alter table public.rides
  add column if not exists fare_negotiable boolean not null default false;

-- Custom destinations without a map pin have no coordinates: fare is agreed
-- in chat and drop_lat/drop_lng stay null.
alter table public.rides alter column drop_lat drop not null;
alter table public.rides alter column drop_lng drop not null;

-- 2. Per-driver Hide / Skip -------------------------------------------------
create table if not exists public.ride_hides (
  driver_id uuid not null references public.profiles(id) on delete cascade,
  ride_id uuid not null references public.rides(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (driver_id, ride_id)
);

create index if not exists ride_hides_ride_idx on public.ride_hides(ride_id);

alter table public.ride_hides enable row level security;

drop policy if exists "drivers read own ride hides" on public.ride_hides;
drop policy if exists "drivers hide rides" on public.ride_hides;
drop policy if exists "drivers unhide own rides" on public.ride_hides;

create policy "drivers read own ride hides" on public.ride_hides
  for select to authenticated
  using (driver_id = auth.uid());

create policy "drivers hide rides" on public.ride_hides
  for insert to authenticated
  with check (
    driver_id = auth.uid()
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role = 'driver'
    )
  );

create policy "drivers unhide own rides" on public.ride_hides
  for delete to authenticated
  using (driver_id = auth.uid());

revoke all on public.ride_hides from anon;
grant select, insert, delete on public.ride_hides to authenticated;

-- 3. Pending-ride chat for drivers -----------------------------------------
-- Drivers may read/send messages on a pending ride so they can negotiate
-- fare/destination before accepting. Accepted rides keep working through the
-- driver_id = auth.uid() branch; once another driver accepts, this access ends.
create or replace function public.is_ride_participant(target_ride uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.rides r
    where r.id = target_ride
      and (
        r.customer_id = auth.uid()
        or r.driver_id = auth.uid()
        or (
          r.status = 'pending'
          and r.driver_id is null
          and exists (
            select 1
            from public.profiles p
            join public.driver_profiles d on d.user_id = p.id
            where p.id = auth.uid() and p.role = 'driver'
          )
        )
      )
  );
$$;

grant execute on function public.is_ride_participant(uuid) to authenticated;

-- Make sure rides/messages stay published for Realtime chat updates.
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
end
$$;

-- 4. Booking RPC (new 11-arg signature + old 8-arg wrapper) ----------------
drop function if exists public.book_ride(
  double precision, double precision, text,
  double precision, double precision, text,
  numeric, numeric
);

drop function if exists public.book_ride(
  double precision, double precision, text, text,
  double precision, double precision, text, text,
  numeric, numeric, boolean
);

create function public.book_ride(
  p_pickup_lat double precision,
  p_pickup_lng double precision,
  p_pickup_address text,
  p_pickup_city text,
  p_drop_lat double precision,
  p_drop_lng double precision,
  p_drop_address text,
  p_drop_city text,
  p_distance_km numeric,
  p_fare numeric,
  p_fare_negotiable boolean
) returns public.rides
language plpgsql
security definer
set search_path = public
as $$
declare
  created public.rides;
  is_negotiable boolean := coalesce(p_fare_negotiable, false);
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if p_pickup_lat is null or p_pickup_lng is null then
    raise exception 'Pickup coordinates are required.';
  end if;
  if nullif(trim(coalesce(p_pickup_address, '')), '') is null then
    raise exception 'Pickup address is required.';
  end if;
  if nullif(trim(coalesce(p_drop_address, '')), '') is null then
    raise exception 'Drop / destination address is required.';
  end if;
  if (p_drop_lat is null) <> (p_drop_lng is null) then
    raise exception 'Drop coordinates must be both set or both empty.';
  end if;
  if p_drop_lat is null and not is_negotiable then
    raise exception 'A destination without coordinates must be marked negotiable.';
  end if;
  if p_drop_lat is not null and not is_negotiable and (p_fare is null or p_distance_km is null) then
    raise exception 'Fare and distance are required for a pinned destination.';
  end if;

  if exists (
    select 1 from public.rides
    where customer_id = auth.uid() and status = 'pending'
  ) then
    raise exception 'You already have a pending ride.';
  end if;

  begin
    insert into public.rides (
      customer_id,
      pickup_lat, pickup_lng, pickup_address, pickup_city,
      drop_lat, drop_lng, drop_address, drop_city,
      distance_km, fare, fare_negotiable
    ) values (
      auth.uid(),
      p_pickup_lat, p_pickup_lng, trim(p_pickup_address), nullif(trim(coalesce(p_pickup_city, '')), ''),
      p_drop_lat, p_drop_lng, trim(p_drop_address), nullif(trim(coalesce(p_drop_city, '')), ''),
      case when is_negotiable then null else p_distance_km end,
      case when is_negotiable then null else p_fare end,
      is_negotiable
    )
    returning * into created;
  exception when unique_violation then
    raise exception 'You already have a pending ride.';
  end;

  return created;
end;
$$;

revoke all on function public.book_ride(
  double precision, double precision, text, text,
  double precision, double precision, text, text,
  numeric, numeric, boolean
) from public;
grant execute on function public.book_ride(
  double precision, double precision, text, text,
  double precision, double precision, text, text,
  numeric, numeric, boolean
) to authenticated;

-- Backwards-compatible 8-argument wrapper for older installed app versions.
create function public.book_ride(
  p_pickup_lat double precision,
  p_pickup_lng double precision,
  p_pickup_address text,
  p_drop_lat double precision,
  p_drop_lng double precision,
  p_drop_address text,
  p_distance_km numeric,
  p_fare numeric
) returns public.rides
language sql
security definer
set search_path = public
as $$
  select public.book_ride(
    p_pickup_lat, p_pickup_lng, p_pickup_address, null,
    p_drop_lat, p_drop_lng, p_drop_address, null,
    p_distance_km, p_fare, false
  );
$$;

revoke all on function public.book_ride(
  double precision, double precision, text,
  double precision, double precision, text,
  numeric, numeric
) from public;
grant execute on function public.book_ride(
  double precision, double precision, text,
  double precision, double precision, text,
  numeric, numeric
) to authenticated;
