-- v1.0.23: Firebase Cloud Messaging (FCM) device tokens for push notifications.
--
-- The mobile app registers its native FCM token after sign-in (when the user
-- keeps the push-notification toggle on) and stores it here. The
-- `send-push` Supabase Edge Function uses the service-role key to read tokens
-- and send FCM HTTP v1 messages when ride events happen.
--
-- Safe to run on an existing project; all statements are idempotent.

create table if not exists public.device_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  token text not null,
  platform text not null default 'android' check (platform in ('android', 'ios')),
  updated_at timestamptz not null default now()
);

create unique index if not exists device_tokens_user_token_key
  on public.device_tokens (user_id, token);
create index if not exists device_tokens_user_idx
  on public.device_tokens (user_id);
create index if not exists device_tokens_token_idx
  on public.device_tokens (token);

alter table public.device_tokens enable row level security;

revoke all on public.device_tokens from anon;
grant select, insert, update, delete on public.device_tokens to authenticated;
grant all on public.device_tokens to service_role;

drop policy if exists "users read own device tokens" on public.device_tokens;
create policy "users read own device tokens" on public.device_tokens
  for select to authenticated
  using (user_id = auth.uid());

drop policy if exists "users insert own device tokens" on public.device_tokens;
create policy "users insert own device tokens" on public.device_tokens
  for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "users update own device tokens" on public.device_tokens;
create policy "users update own device tokens" on public.device_tokens
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "users delete own device tokens" on public.device_tokens;
create policy "users delete own device tokens" on public.device_tokens
  for delete to authenticated
  using (user_id = auth.uid());

notify pgrst, 'reload schema';
