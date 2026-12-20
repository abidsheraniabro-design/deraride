-- v1.0.23: Ride start OTP (safety).
--
-- When a driver accepts a pending ride, the server generates a random 4-digit
-- OTP in rides.start_otp. The customer sees it on their active ride screen and
-- shares it with the driver. The driver must call start_ride_with_otp(...) to
-- move arrived -> in_progress; the transition trigger rejects any direct
-- arrived -> in_progress update that did not come from that RPC.
--
-- The OTP is deliberately never placed in push notifications or logs, and the
-- customer-only get_ride_start_otp RPC returns it only to the ride customer.
--
-- Safe to run on an existing project; all statements are idempotent.

alter table public.rides add column if not exists start_otp text;

comment on column public.rides.start_otp is
  'Random 4-digit ride-start OTP generated on driver acceptance; verified by start_ride_with_otp().';

-- 1. State machine: require a verified OTP for arrived -> in_progress -------
-- Drop the OTP trigger first so the legacy backfill below is not reverted by
-- the "preserve start_otp on metadata updates" branch if this file is re-run.
drop trigger if exists rides_set_start_otp on public.rides;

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
  if new.customer_id is distinct from old.customer_id then
    raise exception 'Ride customer cannot change';
  end if;

  -- Metadata update: status unchanged, driver unchanged, and no ride details
  -- may be rewritten in place. Allows live customer coordinates, agreed_fare
  -- and other metadata-only updates.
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
      or (new.start_otp is distinct from old.start_otp
          and not (old.start_otp is null and new.start_otp ~ '^[0-9]{4}$'))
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
    if coalesce(current_setting('deraride.otp_verified', true), '') <> 'on' then
      raise exception 'Ride start requires the customer 4-digit start OTP. Use start_ride_with_otp().';
    end if;
  elsif old.status = 'in_progress' and new.status = 'completed' then
    if new.driver_id is distinct from old.driver_id then raise exception 'Assigned driver cannot change'; end if;
    new.completed_at := coalesce(new.completed_at, now());
  elsif old.status in ('pending', 'accepted', 'arrived', 'in_progress')
    and new.status = 'cancelled' then
    if new.driver_id is distinct from old.driver_id then
      raise exception 'Assigned driver cannot change when cancelling';
    end if;
    new.cancelled_at := coalesce(new.cancelled_at, now());
    new.cancel_reason := coalesce(
      nullif(trim(coalesce(new.cancel_reason, '')), ''),
      old.cancel_reason,
      'cancelled'
    );
  elsif old.status in ('accepted', 'arrived') and new.status = 'pending' then
    -- Driver release: return the request to the unassigned pending pool.
    if new.driver_id is not null then
      raise exception 'Released ride must be unassigned';
    end if;
    new.accepted_at := null;
    new.completed_at := null;
    new.cancelled_at := null;
    new.cancel_reason := null;
  else
    raise exception 'Invalid ride status transition: % to %', old.status, new.status;
  end if;
  return new;
end;
$$;

-- 2. Backfill legacy accepted/arrived rides, then generate OTPs on accept ---
-- Any ride already accepted or arrived before this migration gets a random
-- server-side OTP so it can still be started after the server gate is enabled.
update public.rides
   set start_otp = lpad((1000 + floor(random() * 9000))::int::text, 4, '0')
 where status in ('accepted', 'arrived')
   and start_otp is null;

create or replace function public.set_ride_start_otp()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.status = 'accepted' and old.status = 'pending' then
    -- Always overwrite on accept, even if a client tried to supply a value.
    new.start_otp := lpad((1000 + floor(random() * 9000))::int::text, 4, '0');
  elsif new.status in ('pending', 'cancelled') and old.status is distinct from new.status then
    new.start_otp := null;
  elsif new.start_otp is distinct from old.start_otp then
    new.start_otp := old.start_otp;
  end if;
  return new;
end;
$$;

drop trigger if exists rides_set_start_otp on public.rides;
create trigger rides_set_start_otp before update on public.rides
for each row execute function public.set_ride_start_otp();

-- 3. Customer-only read of the OTP -----------------------------------------
create or replace function public.get_ride_start_otp(p_ride_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  code text;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  select r.start_otp into code
    from public.rides r
   where r.id = p_ride_id
     and r.customer_id = auth.uid();
  if not found then
    raise exception 'Only the customer on this ride can view the start OTP.';
  end if;
  return code;
end;
$$;

revoke all on function public.get_ride_start_otp(uuid) from public;
grant execute on function public.get_ride_start_otp(uuid) to authenticated;

-- 4. Driver RPC: verify OTP, then transition arrived -> in_progress --------
create or replace function public.start_ride_with_otp(
  p_ride_id uuid,
  p_otp text
) returns public.rides
language plpgsql
security definer
set search_path = public
as $$
declare
  current_ride public.rides;
  updated public.rides;
  supplied text := regexp_replace(coalesce(p_otp, ''), '\s+', '', 'g');
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  select * into current_ride
    from public.rides
   where id = p_ride_id
     for update;
  if current_ride.id is null then
    raise exception 'Ride not found.';
  end if;
  if current_ride.driver_id is distinct from auth.uid() then
    raise exception 'Only the assigned driver can start this ride.';
  end if;
  if current_ride.status <> 'arrived' then
    raise exception 'Mark the ride arrived at pickup before starting it.';
  end if;
  if current_ride.start_otp is null then
    raise exception 'Start OTP is not available for this ride. Ask the customer to reopen the ride.';
  end if;
  if supplied !~ '^[0-9]{4}$' then
    raise exception 'Enter the 4-digit start OTP shown on the customer''s ride screen.';
  end if;
  if supplied <> current_ride.start_otp then
    raise exception 'Incorrect start OTP. Ask the customer for the 4-digit code.';
  end if;

  -- Transaction-local marker checked by enforce_ride_transition().
  perform set_config('deraride.otp_verified', 'on', true);

  update public.rides
     set status = 'in_progress'
   where id = p_ride_id
  returning * into updated;

  return updated;
end;
$$;

revoke all on function public.start_ride_with_otp(uuid, text) from public;
grant execute on function public.start_ride_with_otp(uuid, text) to authenticated;

notify pgrst, 'reload schema';
