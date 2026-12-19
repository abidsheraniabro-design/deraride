-- v1.0.20: DB-authoritative role + driver-setup routing.
--
-- Routing must survive an app data clear / reinstall (the Google account keeps
-- the same auth.users UUID), so the app now reads profiles.role and the
-- driver_profiles row on every session restore and fresh sign-in instead of
-- relying on an AsyncStorage "role selected" flag.
--
-- New Google accounts start with profiles.role = NULL so Role Selection is
-- shown only for genuinely brand-new accounts. Existing accounts keep their
-- saved role. Driver Setup is driven by driver_profiles completeness.
--
-- Safe to re-run on an existing project.

alter table public.profiles alter column role drop not null;

-- NULL is allowed by the existing CHECK (role in ('customer','driver'));
-- re-assert it explicitly and reject blank/unknown values.
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles
  add constraint profiles_role_check
  check (role is null or role in ('customer', 'driver'));

-- New auth users get a profile row with no role yet; the client writes the
-- role chosen on Role Selection (upsert remains available for legacy rows).
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, full_name, avatar_url)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name'),
    new.raw_user_meta_data->>'avatar_url'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

-- Make sure clients can persist the chosen role and driver setup even if
-- table grants drifted on an older project.
grant select, insert, update on public.profiles to authenticated;
grant select, insert, update on public.driver_profiles to authenticated;

notify pgrst, 'reload schema';
