-- v1.0.19: opt-in coarse customer demand presence.
--
-- Customers can optionally turn on "Show me to nearby drivers (area only)".
-- Only an approximate area label, city and rounded coordinates (~2 decimal
-- places, roughly 1 km) are stored. Rows auto-expire after 10-15 minutes and
-- the app refreshes them while the toggle stays on. Raw continuous GPS is
-- never written to this table and driver queries never join profiles/phone.
--
-- Safe to run on an existing project; all statements are idempotent.

create table if not exists public.customer_presence (
  customer_id uuid primary key references public.profiles(id) on delete cascade,
  area_label text not null,
  approx_lat double precision not null check (approx_lat between -90 and 90),
  approx_lng double precision not null check (approx_lng between -180 and 180),
  city text,
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null
);

comment on table public.customer_presence is
  'Opt-in coarse demand pins. Coordinates are rounded by the client (~1 km) and rows expire.';
comment on column public.customer_presence.approx_lat is
  'Approximate latitude rounded to 2-3 decimal places; never continuous raw GPS.';
comment on column public.customer_presence.approx_lng is
  'Approximate longitude rounded to 2-3 decimal places; never continuous raw GPS.';
comment on column public.customer_presence.expires_at is
  'Auto-expiry timestamp (client sets ~12 minutes after publishing).';

create index if not exists customer_presence_expires_idx
  on public.customer_presence (expires_at);

alter table public.customer_presence enable row level security;

revoke all on public.customer_presence from anon;
grant select, insert, update, delete on public.customer_presence to authenticated;

-- Customers fully manage only their own presence row.
drop policy if exists "customer manages own presence" on public.customer_presence;
create policy "customer manages own presence" on public.customer_presence
  for all to authenticated
  using (customer_id = auth.uid())
  with check (customer_id = auth.uid());

-- Authenticated drivers can read non-expired demand rows (coarse area only).
drop policy if exists "drivers read active demand" on public.customer_presence;
create policy "drivers read active demand" on public.customer_presence
  for select to authenticated
  using (
    expires_at > now()
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role = 'driver'
    )
  );

-- Best-effort realtime updates for demand pins (polling remains the fallback).
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'customer_presence'
  ) then
    alter publication supabase_realtime add table public.customer_presence;
  end if;
end $$;

alter table public.customer_presence replica identity full;

-- Remove long-expired pins so the table stays tiny on free-tier projects.
delete from public.customer_presence where expires_at < now() - interval '1 hour';

notify pgrst, 'reload schema';
