-- v1.0.27: live ride request sessions, per-driver offer threads, sticky deal
-- proposals (accept / reject / counter, 60s expiry), mutual-accept booking,
-- post-accept contact/live-location unlock, and automatic 24h / 7d cleanup.
--
-- This migration is additive: existing rides/messages tables and all existing
-- RPCs (book_ride, cancel_ride, release_ride, start_ride_with_otp, ...) keep
-- working unchanged. New lightweight tables:
--   public.ride_offer_sessions  one live session per pending customer request
--   public.ride_offers          one thread/offer per (ride, driver)
--   public.offer_messages       lightweight pre-accept/deal thread messages
--
-- Safe to re-run on an existing project; all statements are idempotent.

-- 1. Tables ----------------------------------------------------------------
create table if not exists public.ride_offer_sessions (
  ride_id uuid primary key references public.rides(id) on delete cascade,
  customer_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'open'
    check (status in ('open', 'matched', 'closed', 'expired')),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.ride_offers (
  id uuid primary key default gen_random_uuid(),
  ride_id uuid not null references public.rides(id) on delete cascade,
  customer_id uuid not null references public.profiles(id) on delete cascade,
  driver_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'active'
    check (status in ('active', 'proposed', 'accepted', 'rejected', 'expired', 'cancelled', 'superseded')),
  proposed_by uuid references public.profiles(id) on delete set null,
  current_rate numeric check (current_rate is null or current_rate > 0),
  proposal_expires_at timestamptz,
  agreed_fare numeric check (agreed_fare is null or agreed_fare > 0),
  accepted_at timestamptz,
  expires_at timestamptz not null default (now() + interval '24 hours'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (ride_id, driver_id)
);

create table if not exists public.offer_messages (
  id uuid primary key default gen_random_uuid(),
  offer_id uuid not null references public.ride_offers(id) on delete cascade,
  ride_id uuid not null references public.rides(id) on delete cascade,
  sender_id uuid references public.profiles(id) on delete set null,
  content text,
  message_type text not null default 'text'
    check (message_type in ('text', 'voice', 'deal', 'system')),
  audio_url text,
  audio_duration numeric,
  deal_rate numeric check (deal_rate is null or deal_rate > 0),
  deal_status text check (deal_status is null or deal_status in ('pending', 'accepted', 'rejected', 'expired')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  constraint offer_message_has_content check (
    nullif(trim(coalesce(content, '')), '') is not null
    or audio_url is not null
    or message_type in ('deal', 'system')
  )
);

create index if not exists ride_offer_sessions_status_expiry_idx
  on public.ride_offer_sessions(status, expires_at);
create index if not exists ride_offers_ride_status_idx
  on public.ride_offers(ride_id, status);
create index if not exists ride_offers_driver_status_idx
  on public.ride_offers(driver_id, status, updated_at desc);
create index if not exists ride_offers_expiry_idx
  on public.ride_offers(expires_at);
create index if not exists ride_offers_proposal_expiry_idx
  on public.ride_offers(proposal_expires_at) where status = 'proposed';
create index if not exists offer_messages_offer_created_idx
  on public.offer_messages(offer_id, created_at);
create index if not exists offer_messages_expiry_idx
  on public.offer_messages(expires_at);

-- 2. Helpers ---------------------------------------------------------------
create or replace function public.offer_is_participant(p_offer_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.ride_offers o
    where o.id = p_offer_id
      and (o.customer_id = auth.uid() or o.driver_id = auth.uid())
  );
$$;

grant execute on function public.offer_is_participant(uuid) to authenticated;

create or replace function public.deal_place_label(
  p_city text,
  p_address text,
  p_fallback text
) returns text
language sql
immutable
as $$
  select coalesce(
    nullif(trim(coalesce(p_city, '')), ''),
    nullif(trim(split_part(coalesce(p_address, ''), ',', 1)), ''),
    p_fallback
  );
$$;

create or replace function public.format_pkr_amount(p_amount numeric)
returns text
language sql
immutable
as $$
  select case
    when p_amount = trunc(p_amount) then trunc(p_amount)::bigint::text
    else trim(to_char(p_amount, 'FM9999999990.99'))
  end;
$$;

create or replace function public.format_ride_deal_message(
  p_rate numeric,
  p_pickup text,
  p_drop text
) returns text
language sql
immutable
as $$
  select 'PKR ' || public.format_pkr_amount(p_rate) || ' | ' ||
    coalesce(nullif(trim(coalesce(p_pickup, '')), ''), 'Pickup') || ' → ' ||
    coalesce(nullif(trim(coalesce(p_drop, '')), ''), 'Drop');
$$;

-- Lock the agreed fare once a deal is mutually accepted. Releasing a ride back
-- to pending clears it so the next negotiation starts fresh.
create or replace function public.guard_ride_agreed_fare()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if old.status = 'pending' then
    return new;
  end if;
  if new.status = 'pending' and old.status in ('accepted', 'arrived') then
    new.agreed_fare := null;
    return new;
  end if;
  if old.agreed_fare is not null and new.agreed_fare is distinct from old.agreed_fare then
    raise exception 'Agreed fare is locked after mutual acceptance.';
  end if;
  return new;
end;
$$;

drop trigger if exists rides_guard_agreed_fare on public.rides;
create trigger rides_guard_agreed_fare
before update on public.rides
for each row execute function public.guard_ride_agreed_fare();

-- 3. Every pending ride gets a live offer session --------------------------
create or replace function public.create_ride_offer_session()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'pending' then
    insert into public.ride_offer_sessions (ride_id, customer_id, status, expires_at)
    values (new.id, new.customer_id, 'open', now() + interval '24 hours')
    on conflict (ride_id) do update
      set customer_id = excluded.customer_id,
          status = 'open',
          expires_at = excluded.expires_at,
          updated_at = now();

    -- A released/returned ride starts a fresh negotiation session.
    if tg_op = 'UPDATE' then
      if old.status is distinct from 'pending' then
        update public.ride_offers
           set status = 'expired',
               proposal_expires_at = null,
               expires_at = now(),
               updated_at = now()
         where ride_id = new.id
           and status = 'accepted';
      end if;
    end if;
  elsif tg_op = 'UPDATE' then
    if old.status is distinct from new.status
      and new.status in ('completed', 'cancelled') then
      update public.ride_offer_sessions
         set status = 'closed', updated_at = now()
       where ride_id = new.id and status = 'open';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists rides_create_offer_session on public.rides;
create trigger rides_create_offer_session
after insert or update of status on public.rides
for each row execute function public.create_ride_offer_session();

-- Backfill sessions for any currently pending requests.
insert into public.ride_offer_sessions (ride_id, customer_id, status, expires_at)
select r.id, r.customer_id, 'open', now() + interval '24 hours'
from public.rides r
where r.status = 'pending'
on conflict (ride_id) do nothing;

-- 4. RLS + grants ----------------------------------------------------------
alter table public.ride_offer_sessions enable row level security;
alter table public.ride_offers enable row level security;
alter table public.offer_messages enable row level security;

drop policy if exists "offer sessions visible to participants" on public.ride_offer_sessions;
create policy "offer sessions visible to participants" on public.ride_offer_sessions
  for select to authenticated
  using (
    customer_id = auth.uid()
    or exists (
      select 1 from public.ride_offers o
      where o.ride_id = ride_offer_sessions.ride_id
        and o.driver_id = auth.uid()
    )
  );

drop policy if exists "offers visible to customer and driver" on public.ride_offers;
create policy "offers visible to customer and driver" on public.ride_offers
  for select to authenticated
  using (customer_id = auth.uid() or driver_id = auth.uid());

drop policy if exists "offer messages visible to offer participants" on public.offer_messages;
create policy "offer messages visible to offer participants" on public.offer_messages
  for select to authenticated
  using (public.offer_is_participant(offer_id));

revoke all on public.ride_offer_sessions from anon;
revoke all on public.ride_offers from anon;
revoke all on public.offer_messages from anon;
grant select on public.ride_offer_sessions to authenticated;
grant select on public.ride_offers to authenticated;
grant select on public.offer_messages to authenticated;

-- 5. Offer thread RPCs -----------------------------------------------------
create or replace function public.ensure_ride_offer(p_ride_id uuid)
returns public.ride_offers
language plpgsql
security definer
set search_path = public
as $$
declare
  ride public.rides;
  session public.ride_offer_sessions;
  existing public.ride_offers;
  created public.ride_offers;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  if not exists (
    select 1
    from public.profiles p
    join public.driver_profiles d on d.user_id = p.id
    where p.id = auth.uid()
      and p.role = 'driver'
      and d.is_online
  ) then
    raise exception 'Go online to chat with customers about ride requests.';
  end if;

  select * into ride from public.rides where id = p_ride_id;
  if ride.id is null then
    raise exception 'Ride request not found.';
  end if;

  insert into public.ride_offer_sessions (ride_id, customer_id, status, expires_at)
  values (ride.id, ride.customer_id, 'open', now() + interval '24 hours')
  on conflict (ride_id) do nothing;

  select * into session
    from public.ride_offer_sessions
   where ride_id = p_ride_id
   for update;

  if session.expires_at <= now() or session.status <> 'open' then
    raise exception 'This ride request has expired. Ask the customer to book again.';
  end if;

  select * into existing
    from public.ride_offers
   where ride_id = p_ride_id and driver_id = auth.uid()
   for update;

  if existing.id is not null then
    if existing.status = 'accepted' and ride.driver_id = auth.uid() then
      return existing;
    end if;
    if existing.status = 'cancelled' or existing.status = 'superseded' then
      raise exception 'This offer thread is no longer available.';
    end if;
    if ride.status <> 'pending' or ride.driver_id is not null then
      raise exception 'This ride request is no longer open.';
    end if;
    -- Reopen an expired/released thread while the request session is live
    -- (for example after a driver releases a confirmed ride or a 60s timeout).
    if existing.status = 'expired' or existing.expires_at <= now() then
      update public.ride_offers
         set status = 'active',
             proposed_by = null,
             current_rate = null,
             proposal_expires_at = null,
             agreed_fare = null,
             accepted_at = null,
             expires_at = session.expires_at,
             updated_at = now()
       where id = existing.id
      returning * into existing;
    end if;
    return existing;
  end if;

  if ride.status <> 'pending' or ride.driver_id is not null then
    raise exception 'This ride request is no longer open.';
  end if;

  begin
    insert into public.ride_offers (ride_id, customer_id, driver_id, status, expires_at)
    values (ride.id, ride.customer_id, auth.uid(), 'active', session.expires_at)
    returning * into created;
  exception when unique_violation then
    select * into created
      from public.ride_offers
     where ride_id = p_ride_id and driver_id = auth.uid();
  end;

  return created;
end;
$$;

create or replace function public.send_offer_message(
  p_offer_id uuid,
  p_content text,
  p_message_type text default 'text',
  p_audio_url text default null,
  p_audio_duration numeric default null
) returns public.offer_messages
language plpgsql
security definer
set search_path = public
as $$
declare
  offer public.ride_offers;
  ride public.rides;
  created public.offer_messages;
  kind text := coalesce(nullif(trim(coalesce(p_message_type, '')), ''), 'text');
  body text := nullif(trim(coalesce(p_content, '')), '');
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  select * into offer from public.ride_offers where id = p_offer_id for update;
  if offer.id is null then
    raise exception 'Offer thread not found.';
  end if;
  if offer.customer_id <> auth.uid() and offer.driver_id <> auth.uid() then
    raise exception 'You are not part of this chat.';
  end if;
  if offer.status in ('cancelled', 'superseded') then
    raise exception 'This chat is closed.';
  end if;
  if offer.expires_at <= now() then
    raise exception 'This chat has expired.';
  end if;

  select * into ride from public.rides where id = offer.ride_id;
  if ride.status in ('completed', 'cancelled') then
    raise exception 'This ride is closed.';
  end if;
  if ride.driver_id is not null and ride.driver_id <> offer.driver_id then
    raise exception 'This ride was confirmed with another driver.';
  end if;

  if kind not in ('text', 'voice') then
    raise exception 'Only text or voice messages can be sent directly.';
  end if;
  if kind = 'text' and body is null then
    raise exception 'Message cannot be empty.';
  end if;
  if kind = 'voice' and nullif(trim(coalesce(p_audio_url, '')), '') is null then
    raise exception 'Voice message is missing audio.';
  end if;

  insert into public.offer_messages (
    offer_id, ride_id, sender_id, content, message_type,
    audio_url, audio_duration, expires_at
  ) values (
    offer.id, offer.ride_id, auth.uid(),
    case when kind = 'text' then body else null end,
    kind,
    case when kind = 'voice' then p_audio_url else null end,
    case when kind = 'voice' then p_audio_duration else null end,
    offer.expires_at
  )
  returning * into created;

  update public.ride_offers
     set updated_at = now()
   where id = offer.id;

  return created;
end;
$$;

create or replace function public.propose_ride_deal(
  p_offer_id uuid,
  p_rate numeric
) returns public.offer_messages
language plpgsql
security definer
set search_path = public
as $$
declare
  offer public.ride_offers;
  ride public.rides;
  created public.offer_messages;
  pickup_label text;
  drop_label text;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if p_rate is null or p_rate <= 0 then
    raise exception 'Enter a fare greater than PKR 0.';
  end if;
  if p_rate > 10000000 then
    raise exception 'Fare is too large.';
  end if;

  select * into offer from public.ride_offers where id = p_offer_id for update;
  if offer.id is null then
    raise exception 'Offer thread not found.';
  end if;
  if offer.customer_id <> auth.uid() and offer.driver_id <> auth.uid() then
    raise exception 'You are not part of this deal.';
  end if;
  if offer.status = 'accepted' then
    raise exception 'This ride is already confirmed.';
  end if;
  if offer.status = 'cancelled' or offer.status = 'superseded' then
    raise exception 'This offer thread is closed.';
  end if;
  if offer.expires_at <= now() then
    raise exception 'This request has expired. Ask the customer to book again.';
  end if;

  select * into ride from public.rides where id = offer.ride_id for update;
  if ride.status <> 'pending' or ride.driver_id is not null then
    raise exception 'This ride request is no longer available.';
  end if;

  pickup_label := public.deal_place_label(ride.pickup_city, ride.pickup_address, 'Pickup');
  drop_label := public.deal_place_label(ride.drop_city, ride.drop_address, 'Drop');

  -- Any older pending proposal from either side is superseded immediately.
  update public.offer_messages
     set deal_status = 'expired'
   where offer_id = offer.id
     and message_type = 'deal'
     and deal_status = 'pending';

  update public.ride_offers
     set status = 'proposed',
         proposed_by = auth.uid(),
         current_rate = p_rate,
         proposal_expires_at = now() + interval '60 seconds',
         agreed_fare = null,
         updated_at = now()
   where id = offer.id
  returning * into offer;

  insert into public.offer_messages (
    offer_id, ride_id, sender_id, content, message_type,
    deal_rate, deal_status, expires_at
  ) values (
    offer.id, offer.ride_id, auth.uid(),
    public.format_ride_deal_message(p_rate, pickup_label, drop_label),
    'deal',
    p_rate,
    'pending',
    offer.expires_at
  )
  returning * into created;

  return created;
end;
$$;

create or replace function public.counter_ride_deal(
  p_offer_id uuid,
  p_rate numeric
) returns public.offer_messages
language plpgsql
security definer
set search_path = public
as $$
begin
  return public.propose_ride_deal(p_offer_id, p_rate);
end;
$$;

create or replace function public.reject_ride_deal(p_offer_id uuid)
returns public.ride_offers
language plpgsql
security definer
set search_path = public
as $$
declare
  offer public.ride_offers;
  updated public.ride_offers;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  select * into offer from public.ride_offers where id = p_offer_id for update;
  if offer.id is null then
    raise exception 'Offer thread not found.';
  end if;
  if offer.customer_id <> auth.uid() and offer.driver_id <> auth.uid() then
    raise exception 'You are not part of this deal.';
  end if;
  if offer.status <> 'proposed' then
    raise exception 'There is no active offer to reject.';
  end if;
  if offer.proposed_by = auth.uid() then
    raise exception 'Wait for the other side to accept, reject or counter.';
  end if;
  if offer.proposal_expires_at is not null and offer.proposal_expires_at <= now() then
    raise exception 'This offer has expired. Send a new price to continue.';
  end if;

  update public.offer_messages
     set deal_status = 'rejected'
   where offer_id = offer.id
     and message_type = 'deal'
     and deal_status = 'pending';

  update public.ride_offers
     set status = 'expired',
         proposal_expires_at = null,
         updated_at = now()
   where id = offer.id
  returning * into updated;

  insert into public.offer_messages (
    offer_id, ride_id, sender_id, content, message_type, expires_at
  ) values (
    offer.id, offer.ride_id, null,
    'Offer rejected — send a new price to continue.',
    'system',
    offer.expires_at
  );

  return updated;
end;
$$;

create or replace function public.accept_ride_deal(p_offer_id uuid)
returns public.ride_offers
language plpgsql
security definer
set search_path = public
as $$
declare
  offer public.ride_offers;
  ride public.rides;
  updated public.ride_offers;
  fare_text text;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  select * into offer from public.ride_offers where id = p_offer_id for update;
  if offer.id is null then
    raise exception 'Offer thread not found.';
  end if;
  if offer.customer_id <> auth.uid() and offer.driver_id <> auth.uid() then
    raise exception 'You are not part of this deal.';
  end if;
  if offer.status = 'accepted' then
    return offer;
  end if;
  if offer.status <> 'proposed' or offer.current_rate is null then
    raise exception 'There is no active offer to accept.';
  end if;
  if offer.proposal_expires_at is null or offer.proposal_expires_at <= now() then
    -- cleanup_ride_offers() persists the expired state; raising rolls back
    -- writes in this transaction, so only report the expiry here.
    raise exception 'This offer has expired. Send a new price to continue.';
  end if;
  if offer.proposed_by = auth.uid() then
    raise exception 'Wait for the other side to accept or send a counter offer.';
  end if;

  select * into ride from public.rides where id = offer.ride_id for update;
  if ride.status <> 'pending' or ride.driver_id is not null then
    raise exception 'This ride request is no longer available.';
  end if;
  if not exists (
    select 1
    from public.profiles p
    join public.driver_profiles d on d.user_id = p.id
    where p.id = offer.driver_id and p.role = 'driver' and d.is_online
  ) then
    raise exception 'The driver is offline. Ask them to go online and try again.';
  end if;

  -- Mutual acceptance books the ride at the locked deal fare.
  update public.rides
     set status = 'accepted',
         driver_id = offer.driver_id,
         agreed_fare = offer.current_rate
   where id = ride.id
  returning * into ride;

  update public.ride_offers
     set status = 'accepted',
         agreed_fare = offer.current_rate,
         accepted_at = now(),
         proposal_expires_at = null,
         expires_at = now() + interval '7 days',
         updated_at = now()
   where id = offer.id
  returning * into updated;

  update public.offer_messages
     set deal_status = 'accepted'
   where offer_id = offer.id
     and message_type = 'deal'
     and deal_status = 'pending';

  -- Every message in the confirmed offer thread is retained for 7 days.
  update public.offer_messages
     set expires_at = updated.expires_at
   where offer_id = offer.id;

  fare_text := public.format_pkr_amount(offer.current_rate);
  insert into public.offer_messages (
    offer_id, ride_id, sender_id, content, message_type, expires_at
  ) values (
    offer.id, offer.ride_id, null,
    'Ride Confirmed — Agreed Fare: PKR ' || fare_text,
    'system',
    updated.expires_at
  );

  -- Every competing driver thread/bubble is expired and removed immediately.
  update public.offer_messages om
     set deal_status = 'expired'
    from public.ride_offers ro
   where om.offer_id = ro.id
     and ro.ride_id = offer.ride_id
     and ro.id <> offer.id
     and om.message_type = 'deal'
     and om.deal_status = 'pending';

  update public.ride_offers
     set status = 'expired',
         proposal_expires_at = null,
         updated_at = now(),
         expires_at = now()
   where ride_id = offer.ride_id
     and id <> offer.id;

  insert into public.offer_messages (
    offer_id, ride_id, sender_id, content, message_type, expires_at
  )
  select o.id, o.ride_id, null, 'Ride confirmed with another driver.', 'system', now()
  from public.ride_offers o
  where o.ride_id = offer.ride_id and o.id <> offer.id;

  update public.ride_offer_sessions
     set status = 'matched',
         expires_at = updated.expires_at,
         updated_at = now()
   where ride_id = offer.ride_id;

  return updated;
end;
$$;

revoke all on function public.ensure_ride_offer(uuid) from public;
revoke all on function public.send_offer_message(uuid, text, text, text, numeric) from public;
revoke all on function public.propose_ride_deal(uuid, numeric) from public;
revoke all on function public.counter_ride_deal(uuid, numeric) from public;
revoke all on function public.reject_ride_deal(uuid) from public;
revoke all on function public.accept_ride_deal(uuid) from public;

grant execute on function public.ensure_ride_offer(uuid) to authenticated;
grant execute on function public.send_offer_message(uuid, text, text, text, numeric) to authenticated;
grant execute on function public.propose_ride_deal(uuid, numeric) to authenticated;
grant execute on function public.counter_ride_deal(uuid, numeric) to authenticated;
grant execute on function public.reject_ride_deal(uuid) to authenticated;
grant execute on function public.accept_ride_deal(uuid) to authenticated;

-- 6. Expiry + cleanup (safe to call from clients, cron or Edge Function) ----
create or replace function public.cleanup_ride_offers()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  expired_proposals integer := 0;
  cancelled_requests integer := 0;
  deleted_offers integer := 0;
  deleted_offer_messages integer := 0;
  deleted_ride_messages integer := 0;
  deleted_sessions integer := 0;
begin
  -- 60-second offer proposal timeout. Existing proposal card is marked expired
  -- and the thread can immediately propose/counter again.
  update public.offer_messages om
     set deal_status = 'expired'
    from public.ride_offers ro
   where om.offer_id = ro.id
     and om.message_type = 'deal'
     and om.deal_status = 'pending'
     and ro.status = 'proposed'
     and ro.proposal_expires_at is not null
     and ro.proposal_expires_at <= now();

  update public.ride_offers
     set status = 'expired',
         proposal_expires_at = null,
         updated_at = now()
   where status = 'proposed'
     and proposal_expires_at is not null
     and proposal_expires_at <= now();
  get diagnostics expired_proposals = row_count;

  update public.ride_offer_sessions
     set status = 'expired', updated_at = now()
   where status = 'open' and expires_at <= now();

  -- Unaccepted requests older than 24h are closed so nobody is stuck and the
  -- free-tier database does not accumulate stale pending rows.
  update public.rides
     set status = 'cancelled',
         cancelled_at = coalesce(cancelled_at, now()),
         cancel_reason = coalesce(nullif(cancel_reason, ''), 'expired_cleanup')
   where status = 'pending'
     and created_at <= now() - interval '24 hours';
  get diagnostics cancelled_requests = row_count;

  -- Unaccepted offers/chats/messages expire within 24h; accepted offers and
  -- their messages expire 7 days after acceptance. Deleting the offer cascades
  -- to offer_messages.
  delete from public.ride_offers
   where expires_at <= now();
  get diagnostics deleted_offers = row_count;

  delete from public.offer_messages
   where expires_at <= now();
  get diagnostics deleted_offer_messages = row_count;

  delete from public.ride_offer_sessions s
   where s.expires_at <= now()
     and not exists (
       select 1 from public.ride_offers o where o.ride_id = s.ride_id and o.expires_at > now()
     );
  get diagnostics deleted_sessions = row_count;

  -- Existing post-accept ride chat retention stays at 7 days.
  delete from public.messages m
   using public.rides r
   where m.ride_id = r.id
     and r.status in ('accepted', 'completed', 'cancelled')
     and coalesce(r.completed_at, r.cancelled_at, r.accepted_at, r.created_at)
       <= now() - interval '7 days';
  get diagnostics deleted_ride_messages = row_count;

  return jsonb_build_object(
    'expired_proposals', expired_proposals,
    'cancelled_requests', cancelled_requests,
    'deleted_offers', deleted_offers,
    'deleted_offer_messages', deleted_offer_messages,
    'deleted_sessions', deleted_sessions,
    'deleted_ride_messages', deleted_ride_messages
  );
end;
$$;

revoke all on function public.cleanup_ride_offers() from public;
grant execute on function public.cleanup_ride_offers() to authenticated;

-- Optional pg_cron schedule when the extension is already enabled on the
-- Supabase project (dynamic so migration succeeds when pg_cron is absent):
--   select cron.schedule('cleanup-deraride-offers', '0 * * * *',
--     $$select public.cleanup_ride_offers()$$);
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    execute $cron$
      select cron.schedule(
        'cleanup-deraride-offers',
        '15 * * * *',
        'select public.cleanup_ride_offers()'
      )
    $cron$;
  end if;
exception when others then
  -- Cron setup is best-effort; clients also call cleanup_ride_offers().
  null;
end
$$;

-- 7. Realtime publication (lightweight tables only) -------------------------
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'ride_offers'
  ) then
    execute 'alter publication supabase_realtime add table public.ride_offers';
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'offer_messages'
  ) then
    execute 'alter publication supabase_realtime add table public.offer_messages';
  end if;
end
$$;

alter table public.ride_offers replica identity full;
alter table public.offer_messages replica identity full;

grant select on public.ride_offers to authenticated;
grant select on public.offer_messages to authenticated;

notify pgrst, 'reload schema';
