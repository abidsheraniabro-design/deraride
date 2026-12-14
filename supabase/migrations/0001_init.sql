create extension if not exists pgcrypto;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role text check (role in ('customer','driver')) not null,
  full_name text,
  phone text,
  avatar_url text,
  created_at timestamptz not null default now()
);

create table public.driver_profiles (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  car_model text not null,
  car_year int check (car_year between 1900 and 2100),
  car_color text not null,
  number_plate text not null,
  car_photo_url text not null,
  license_photo_url text,
  is_online boolean not null default false,
  avg_rating numeric(2,1) not null default 5.0,
  created_at timestamptz not null default now()
);

create table public.drivers_live (
  driver_id uuid primary key references public.profiles(id) on delete cascade,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  heading double precision,
  updated_at timestamptz not null default now()
);

create table public.rides (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.profiles(id),
  driver_id uuid references public.profiles(id),
  status text not null default 'pending' check (status in ('pending','accepted','arrived','in_progress','completed','cancelled')),
  pickup_lat double precision not null, pickup_lng double precision not null, pickup_address text,
  drop_lat double precision not null, drop_lng double precision not null, drop_address text,
  distance_km numeric, fare numeric, created_at timestamptz not null default now(),
  accepted_at timestamptz, completed_at timestamptz, cancelled_at timestamptz, cancel_reason text
);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  ride_id uuid not null references public.rides(id) on delete cascade,
  sender_id uuid not null references public.profiles(id), content text, image_url text,
  is_read boolean not null default false, created_at timestamptz not null default now(),
  constraint message_has_content check (nullif(trim(content), '') is not null or image_url is not null)
);

create table public.ratings (
  id uuid primary key default gen_random_uuid(), ride_id uuid not null references public.rides(id) on delete cascade,
  rater_id uuid not null references public.profiles(id), ratee_id uuid not null references public.profiles(id),
  stars int not null check (stars between 1 and 5), comment text, created_at timestamptz not null default now(),
  unique (ride_id, rater_id)
);

create index rides_pending_created_idx on public.rides(status, created_at) where status = 'pending';
create index rides_customer_created_idx on public.rides(customer_id, created_at desc);
create index rides_driver_completed_idx on public.rides(driver_id, completed_at desc) where status = 'completed';
create index messages_ride_created_idx on public.messages(ride_id, created_at);
create index ratings_ratee_idx on public.ratings(ratee_id);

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
create trigger rides_enforce_transition before insert or update on public.rides
for each row execute function public.enforce_ride_transition();

create or replace function public.validate_ride_rating()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from rides where id = new.ride_id and status = 'completed' and driver_id = new.ratee_id and customer_id = new.rater_id) then
    raise exception 'Only the customer can rate the assigned driver after ride completion';
  end if;
  return new;
end;
$$;
create trigger ratings_validate before insert or update on public.ratings
for each row execute function public.validate_ride_rating();

create or replace function public.is_ride_participant(target_ride uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from rides where id = target_ride and (customer_id = auth.uid() or driver_id = auth.uid()));
$$;

create or replace function public.refresh_driver_rating()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update driver_profiles set avg_rating = (select round(avg(stars)::numeric, 1) from ratings where ratee_id = new.ratee_id)
  where user_id = new.ratee_id;
  return new;
end;
$$;
create trigger ratings_refresh_driver after insert or update on ratings for each row execute function public.refresh_driver_rating();

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, role, full_name, avatar_url)
  values (new.id, 'customer', coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name'), new.raw_user_meta_data->>'avatar_url')
  on conflict (id) do nothing;
  return new;
end;
$$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

alter table profiles enable row level security;
alter table driver_profiles enable row level security;
alter table drivers_live enable row level security;
alter table rides enable row level security;
alter table messages enable row level security;
alter table ratings enable row level security;

create policy "authenticated read profiles" on profiles for select to authenticated using (true);
create policy "own profile update" on profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
create policy "own profile insert" on profiles for insert to authenticated with check (id = auth.uid());
create policy "read driver profiles" on driver_profiles for select to authenticated using (true);
create policy "driver owns profile" on driver_profiles for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "read live drivers" on drivers_live for select to authenticated using (true);
create policy "driver owns live row" on drivers_live for all to authenticated using (driver_id = auth.uid()) with check (driver_id = auth.uid());
create policy "customer creates rides" on rides for insert to authenticated with check (customer_id = auth.uid() and exists (select 1 from profiles p where p.id = auth.uid() and p.role = 'customer'));
create policy "participants and drivers read rides" on rides for select to authenticated using (customer_id = auth.uid() or driver_id = auth.uid() or (status = 'pending' and exists (select 1 from profiles p where p.id = auth.uid() and p.role = 'driver')));
create policy "customer cancels or driver updates ride" on rides for update to authenticated using (customer_id = auth.uid() or driver_id = auth.uid() or (status = 'pending' and exists (select 1 from profiles p join driver_profiles d on d.user_id = p.id where p.id = auth.uid() and p.role = 'driver' and d.is_online))) with check (customer_id = customer_id and (driver_id is null or driver_id = auth.uid()));
create policy "participants read messages" on messages for select to authenticated using (public.is_ride_participant(ride_id));
create policy "participants send messages" on messages for insert to authenticated with check (sender_id = auth.uid() and public.is_ride_participant(ride_id));
create policy "participants mark messages read" on messages for update to authenticated using (public.is_ride_participant(ride_id)) with check (public.is_ride_participant(ride_id));
create policy "read ratings" on ratings for select to authenticated using (true);
create policy "participants rate completed ride" on ratings for insert to authenticated with check (rater_id = auth.uid() and public.is_ride_participant(ride_id));

insert into storage.buckets (id, name, public) values ('ride-photos', 'ride-photos', true) on conflict (id) do nothing;
create policy "authenticated upload ride photos" on storage.objects for insert to authenticated with check (bucket_id = 'ride-photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "public read ride photos" on storage.objects for select using (bucket_id = 'ride-photos');
create policy "own ride photo update" on storage.objects for update to authenticated using (bucket_id = 'ride-photos' and (storage.foldername(name))[1] = auth.uid()::text);

alter publication supabase_realtime add table public.rides;
alter publication supabase_realtime add table public.messages;
alter publication supabase_realtime add table public.drivers_live;
