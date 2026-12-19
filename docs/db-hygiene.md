# Dera Ride v1.0.17 — DB & Storage Hygiene Audit (v1.0.18–v1.0.20 notes)

Audit of `supabase/migrations/0001`–`0010` and the current mobile client
(`app/`, `components/`, `lib/`, `hooks/`, `store/`, `scripts/`). No database
objects are dropped automatically; review and run any optional SQL manually in
the Supabase SQL editor only if you are sure no older installed client needs it.

The 7-day automatic cleanup (`scripts/cleanup-chat.mjs`,
`.github/workflows/cleanup-chat.yml`) is unchanged and keeps running daily.

## Objects actively used by the app (keep)

| Object | Used by |
| --- | --- |
| `profiles`, `driver_profiles`, `rides`, `messages`, `ratings`, `drivers_live` | App queries / writes |
| `ride_hides` | Legacy table kept for older installed clients / `pilot-cleanup.mjs`; the v1.0.18+ client no longer reads or writes it (Hide/Skip is a local 3-minute snooze in AsyncStorage) |
| `RPC book_ride(11 args)` | `app/(customer)/home.tsx` |
| `RPC cancel_ride`, `release_ride` | `lib/rideActions.ts` |
| `enforce_ride_transition` trigger | Ride state machine / metadata updates |
| `validate_ride_rating`, `refresh_driver_rating` triggers | Rating validation + `avg_rating` |
| `is_ride_participant` | Messages RLS (including pending-ride chat) |
| `handle_new_user` trigger | OAuth profile creation (`0012` creates new profiles with `role = NULL` until Role Selection; existing roles kept) |
| Storage buckets `avatars`, `car-photos` | Profile / car photo uploads (`lib/images.ts`) |
| Storage bucket `chat-voice` | Voice notes (`components/RideChat.tsx`) |
| Policies: profiles, driver_profiles, drivers_live, rides (participants/online drivers), messages (read/send), ratings (read/rate completed), chat-voice, avatars, car-photos (and legacy ride_hides) | Current queries + Realtime RLS |

## Legacy / unused objects left by older migrations

| Object | Origin | Status / recommendation |
| --- | --- | --- |
| `public.driver_reviews` view | `0007` | **Unused.** `DriverScoreBadge` queries `ratings` + `profiles` directly. Optional manual drop below. |
| `public.messages.is_read` column + policy `"participants mark messages read"` | `0001` | **Unused.** The app never reads or updates `is_read`. Optional manual cleanup. |
| `public.messages.image_url` column | `0001` | **Legacy image chat.** Current UI only sends text/voice; keep column/policy only if old rows or another client may still read it. Remove only after checking `image_url is not null` rows. |
| `ride-photos` bucket + policies `"authenticated upload ride photos"`, `"public read ride photos"`, `"own ride photo update"` | `0001` | **Unused by current app.** No current code uploads to or reads `ride-photos`. Optional manual drop after confirming no objects are needed. |
| `book_ride(8 args)` compatibility wrapper | `0006` | **Legacy compatibility** for app builds before v1.0.11. Keep while older APKs are still installed; drop after forcing an upgrade to ≥ v1.0.11. |
| Replaced policies: `"participants and drivers read rides"`, `"customer cancels or driver updates ride"`, `"participants and online drivers update rides"`, `"participants and drivers read rides"` old variants | `0001` / `0008` / `0009` | **Already dropped** by later migrations (`drop policy if exists`). If a project has drifted, inspect `pg_policies` with the query below. |
| Edge functions `accept-ride`, `complete-ride` | pre-RPC era | **Removed from the repo in v1.0.17** (no client call site). If deployed on Supabase, delete manually with `supabase functions delete accept-ride` / `complete-ride`. |
| Legacy storage buckets `chat-images`, `chat-media`, `chat-photos` | pre-v1.0.8 | Not created by any current migration; only listed in cleanup scripts so old orphaned files can still be removed. Drop manually only if they exist and are empty. |
| Other older `message_has_content` check variants | `0001` / `0003` | Replaced by `0003`; verification query below confirms the current constraint includes `audio_url`. |

## Manual verification queries (read-only)

```sql
-- Policies currently present in the public schema
select schemaname, tablename, policyname, cmd, roles
from pg_policies
where schemaname in ('public', 'storage')
order by schemaname, tablename, policyname;

-- Functions / overloads in public
select p.proname, pg_get_function_identity_arguments(p.oid) as args
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
order by p.proname, args;

-- Views in public
select table_schema, table_name
from information_schema.views
where table_schema = 'public';

-- v1.0.18 adds supabase/migrations/0010_booking_resilience.sql (replaces book_ride with stale-pending replacement)
-- v1.0.19 adds supabase/migrations/0011_customer_presence.sql (opt-in coarse customer demand table with RLS, expiry index, Realtime publication and auto-cleanup of rows expired over an hour ago)
-- v1.0.20 adds supabase/migrations/0012_role_setup_routing.sql (nullable profiles.role for brand-new accounts, handle_new_user without default role, owner grants; client routes from DB role + driver_profiles completeness)

-- Check whether legacy columns still hold data before dropping
select count(*) filter (where image_url is not null) as messages_with_image_url,
       count(*) filter (where is_read) as messages_marked_read
from public.messages;

-- Verify the active ride-photos policies/bucket before removing
select id, name, public, created_at from storage.buckets where id = 'ride-photos';
```

## Optional non-auto-run cleanup SQL

Saved separately at `supabase/manual/v1.0.17_optional_legacy_cleanup.sql` (outside
`supabase/migrations/`, so it is **not** part of the automatic migration run).
Review it, uncomment only the blocks you want, and run manually in SQL editor.

## Pre-pilot test data cleanup script

`scripts/pilot-cleanup.mjs` is a **manual, dry-run-by-default** script that:
- deletes old test rides (`--before=<ISO>`, default statuses `completed,cancelled`,
  or explicit `--ride-ids=<uuid,...>`) and their messages, ratings, hidden rows;
- removes storage objects referenced by those messages;
- scans `chat-voice`, `avatars`, `car-photos`, and legacy chat/ride-photo buckets
  for files older than the cutoff that are no longer referenced by any DB row and
  removes them.

It requires `SUPABASE_SERVICE_ROLE_KEY` and never runs with `--apply` unless passed
explicitly:

```bash
node scripts/pilot-cleanup.mjs --before=2026-12-01T00:00:00Z            # dry run
node scripts/pilot-cleanup.mjs --before=2026-12-01T00:00:00Z --apply    # destructive
```
