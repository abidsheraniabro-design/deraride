-- One pending ride per customer + atomic booking RPC used by the app.
-- The production project already has these applied; this file keeps fresh
-- installs in sync with the mobile client calling supabase.rpc('book_ride').
create unique index if not exists one_pending_ride_per_customer
  on public.rides(customer_id) where status = 'pending';

drop function if exists public.book_ride(
  double precision, double precision, text,
  double precision, double precision, text,
  numeric, numeric
);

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
language plpgsql
security definer
set search_path = public
as $$
declare
  created public.rides;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if exists (
    select 1 from public.rides
    where customer_id = auth.uid() and status = 'pending'
  ) then
    raise exception 'You already have a pending ride.';
  end if;

  insert into public.rides (
    customer_id, pickup_lat, pickup_lng, pickup_address,
    drop_lat, drop_lng, drop_address, distance_km, fare
  ) values (
    auth.uid(), p_pickup_lat, p_pickup_lng, p_pickup_address,
    p_drop_lat, p_drop_lng, p_drop_address, p_distance_km, p_fare
  )
  returning * into created;

  return created;
end;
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
