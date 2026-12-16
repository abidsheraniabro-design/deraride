-- v1.0.13: active-ride control for both roles.
--
-- Previously only `pending -> cancelled` was allowed by the transition
-- trigger and the customer UPDATE policy blocked cancelling a ride once a
-- driver was assigned. This migration lets:
--   * the customer cancel any active ride (pending/accepted/arrived/in_progress)
--   * the driver cancel their active ride (accepted/arrived/in_progress)
--   * the driver release an accepted/arrived ride back to the pending pool
--
-- Safe to re-run on an existing project.

-- 1. Allow cancellation from every active state and driver release ---------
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

-- 2. Update policy: participants can update their own rides -----------------
-- Customers must be able to cancel an assigned active ride; drivers must be
-- able to update/release their assigned ride; online drivers can still accept
-- unassigned pending requests.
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

-- 3. RPCs used by the app (security definer keeps role checks explicit) -----
create or replace function public.cancel_ride(
  p_ride_id uuid,
  p_reason text default 'cancelled'
) returns public.rides
language plpgsql
security definer
set search_path = public
as $$
declare
  updated public.rides;
  reason text := coalesce(nullif(trim(coalesce(p_reason, '')), ''), 'cancelled');
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  update public.rides
     set status = 'cancelled',
         cancelled_at = coalesce(cancelled_at, now()),
         cancel_reason = reason
   where id = p_ride_id
     and status in ('pending', 'accepted', 'arrived', 'in_progress')
     and (customer_id = auth.uid() or driver_id = auth.uid())
  returning * into updated;
  if updated.id is null then
    raise exception 'Ride cannot be cancelled (not found, not yours, or already closed).';
  end if;
  return updated;
end;
$$;

create or replace function public.release_ride(p_ride_id uuid) returns public.rides
language plpgsql
security definer
set search_path = public
as $$
declare
  updated public.rides;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  update public.rides
     set status = 'pending',
         driver_id = null,
         accepted_at = null,
         completed_at = null,
         cancelled_at = null,
         cancel_reason = null
   where id = p_ride_id
     and status in ('accepted', 'arrived')
     and driver_id = auth.uid()
  returning * into updated;
  if updated.id is null then
    raise exception 'Ride cannot be released (not found, not assigned to you, or already started).';
  end if;
  return updated;
end;
$$;

grant execute on function public.cancel_ride(uuid, text) to authenticated;
grant execute on function public.release_ride(uuid) to authenticated;

notify pgrst, 'reload schema';
