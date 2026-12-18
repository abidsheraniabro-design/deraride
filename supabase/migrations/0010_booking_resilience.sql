-- v1.0.18: booking resilience after cancellation.
--
-- The unique partial index one_pending_ride_per_customer only blocks rows
-- whose status is 'pending'. A previously cancelled ride can never block a
-- new booking at the database level, but a stale pending row (for example
-- from an older client whose cancel request never reached the server) used
-- to make book_ride fail with "You already have a pending ride." forever.
--
-- This replaces book_ride so a new booking atomically cancels any stale
-- pending ride for the same customer (cancel_reason =
-- 'replaced_by_new_booking') before inserting the fresh pending ride. The
-- release build also supports projects that have not applied this migration
-- yet by cancelling the stale pending row and retrying once.
--
-- Safe to re-run on an existing project.

create unique index if not exists one_pending_ride_per_customer
  on public.rides(customer_id) where status = 'pending';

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

  -- Serialise concurrent bookings for the same customer.
  perform pg_advisory_xact_lock(hashtext(auth.uid()::text)::bigint);

  -- Replace any stale pending request instead of blocking the customer.
  update public.rides
     set status = 'cancelled',
         cancelled_at = coalesce(cancelled_at, now()),
         cancel_reason = 'replaced_by_new_booking'
   where customer_id = auth.uid()
     and status = 'pending';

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

-- The 8-argument compatibility wrapper from 0006 delegates to the 11-argument
-- function, so it automatically inherits the stale-pending replacement.
notify pgrst, 'reload schema';
