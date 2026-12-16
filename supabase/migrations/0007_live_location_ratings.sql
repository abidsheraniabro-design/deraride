-- v1.0.12: two-way live location, realtime ride alerts, ratings scoreboard.
--
-- The customer app now broadcasts its position every 5 seconds during an
-- active ride and mirrors the last position into public.rides so a driver who
-- opens the ride screen late still sees the customer immediately. Fare is
-- agreed in chat; agreed_fare optionally stores the recorded amount.
--
-- Safe to run on an existing project; all statements are idempotent.

-- 1. Customer live coordinates ---------------------------------------------
alter table public.rides add column if not exists customer_lat double precision;
alter table public.rides add column if not exists customer_lng double precision;

-- Optional negotiated price recorded by the driver after chat agreement.
-- Fare itself stays null for negotiable rides; booking never waits for it.
alter table public.rides add column if not exists agreed_fare numeric;

comment on column public.rides.customer_lat is
  'Last live customer latitude while accepted/arrived/in_progress (refreshed every ~10s).';
comment on column public.rides.customer_lng is
  'Last live customer longitude while accepted/arrived/in_progress (refreshed every ~10s).';
comment on column public.rides.agreed_fare is
  'Optional price agreed with the customer in chat; public.rides.fare stays null for negotiable rides.';

-- 2. Allow same-status updates ---------------------------------------------
-- The original transition trigger rejected every UPDATE that did not change
-- the status, which would also reject live customer coordinates. Keep the
-- strict status state machine, but allow metadata-only updates that leave the
-- status and assigned driver unchanged.
create or replace function public.enforce_ride_transition()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'pending' or new.driver_id is not null then
      raise exception 'New rides must start pending without a driver';
    end if;
    if not exists (select 1 from profiles where id = new.customer_id and role = 'customer') then
      raise exception 'Only customer accounts can create rides';
    end if;
    return new;
  end if;
  if new.customer_id <> old.customer_id then raise exception 'Ride customer cannot change'; end if;

  -- Metadata update: status unchanged, driver unchanged, and no ride details
  -- may be rewritten in place. This allows the customer live coordinates and
  -- the driver's optional agreed_fare.
  if new.status = old.status then
    if new.driver_id is distinct from old.driver_id then
      raise exception 'Assigned driver cannot change without a status transition';
    end if;
    if new.pickup_lat is distinct from old.pickup_lat
      or new.pickup_lng is distinct from old.pickup_lng
      or new.pickup_address is distinct from old.pickup_address
      or new.pickup_city is distinct from old.pickup_city
      or new.drop_lat is distinct from old.drop_lat
      or new.drop_lng is distinct from old.drop_lng
      or new.drop_address is distinct from old.drop_address
      or new.drop_city is distinct from old.drop_city
      or new.distance_km is distinct from old.distance_km
      or new.fare is distinct from old.fare
      or new.fare_negotiable is distinct from old.fare_negotiable
      or new.accepted_at is distinct from old.accepted_at
      or new.completed_at is distinct from old.completed_at
      or new.cancelled_at is distinct from old.cancelled_at
    then
      raise exception 'Ride details cannot change without a status transition';
    end if;
    return new;
  end if;

  if old.status = 'pending' and new.status = 'accepted' then
    if new.driver_id is null or not exists (
      select 1 from profiles p join driver_profiles d on d.user_id = p.id
      where p.id = new.driver_id and p.role = 'driver' and d.is_online
    ) then raise exception 'Only an online onboarded driver can accept a ride'; end if;
    new.accepted_at := coalesce(new.accepted_at, now());
  elsif old.status = 'accepted' and new.status = 'arrived' then
    if new.driver_id is distinct from old.driver_id then raise exception 'Assigned driver cannot change'; end if;
  elsif old.status = 'arrived' and new.status = 'in_progress' then
    if new.driver_id is distinct from old.driver_id then raise exception 'Assigned driver cannot change'; end if;
  elsif old.status = 'in_progress' and new.status = 'completed' then
    if new.driver_id is distinct from old.driver_id then raise exception 'Assigned driver cannot change'; end if;
    new.completed_at := coalesce(new.completed_at, now());
  elsif old.status = 'pending' and new.status = 'cancelled' then
    new.cancelled_at := coalesce(new.cancelled_at, now());
  else
    raise exception 'Invalid ride status transition: % to %', old.status, new.status;
  end if;
  return new;
end;
$$;

-- 3. Driver reviews / scoreboard -------------------------------------------
-- public.ratings already allows authenticated SELECT and the trigger keeps
-- driver_profiles.avg_rating in sync. Add a small convenience view so a driver
-- can load their latest reviews in one query without extra tables.
create or replace view public.driver_reviews as
  select
    r.id,
    r.ride_id,
    r.rater_id,
    r.ratee_id,
    r.stars,
    r.comment,
    r.created_at,
    p.full_name as reviewer_name
  from public.ratings r
  left join public.profiles p on p.id = r.rater_id;

grant select on public.driver_reviews to authenticated;

-- 4. Keep rides published for realtime status/location updates -------------
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'rides'
  ) then
    alter publication supabase_realtime add table public.rides;
  end if;
end
$$;

-- 5. Keep route distance for negotiable rides ------------------------------
-- v1.0.11 discarded distance when a ride was negotiable. Distance is useful
-- for the driver popup/ETA even when the price is agreed in chat, so keep the
-- distance and store only the fare as null.
create or replace function public.book_ride(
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
  if not is_negotiable and p_fare is null then
    raise exception 'Fare is required for a fixed-price ride.';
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
      p_distance_km,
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
