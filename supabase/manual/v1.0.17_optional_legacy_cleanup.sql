-- Dera Ride v1.0.17 — OPTIONAL legacy cleanup SQL.
--
-- NOT auto-run: this file lives outside supabase/migrations/ and is never
-- executed by CI or the app. Read docs/db-hygiene.md first, review every
-- statement, uncomment only the blocks you want, then run manually in the
-- Supabase SQL editor.
--
-- Keep the 8-argument book_ride wrapper while older APKs (< v1.0.11) may
-- still call it; drop it only after all users are on >= v1.0.11.

-- 1. Unused convenience view (app queries ratings + profiles directly).
-- drop view if exists public.driver_reviews;

-- 2. Legacy image-chat column and read-receipt column/policy.
-- Only run after checking data:
--   select count(*) filter (where image_url is not null) as images,
--          count(*) filter (where is_read) as read_rows
--   from public.messages;
-- drop policy if exists "participants mark messages read" on public.messages;
-- alter table public.messages drop column if exists is_read;
-- alter table public.messages drop column if exists image_url;

-- 3. Legacy ride-photos bucket + policies (current app uses avatars,
--    car-photos and chat-voice only).
-- drop policy if exists "authenticated upload ride photos" on storage.objects;
-- drop policy if exists "public read ride photos" on storage.objects;
-- drop policy if exists "own ride photo update" on storage.objects;
-- delete from storage.objects where bucket_id = 'ride-photos';
-- delete from storage.buckets where id = 'ride-photos';

-- 4. Legacy empty chat image buckets (may not exist).
-- delete from storage.objects
--  where bucket_id in ('chat-images', 'chat-media', 'chat-photos');
-- delete from storage.buckets
--  where id in ('chat-images', 'chat-media', 'chat-photos');

-- 5. Old 8-argument book_ride wrapper (only after retiring pre-v1.0.11 APKs).
-- drop function if exists public.book_ride(
--   double precision, double precision, text,
--   double precision, double precision, text,
--   numeric, numeric
-- );

-- 6. Edge functions removed from the repo (delete via Supabase CLI if deployed):
--   supabase functions delete accept-ride
--   supabase functions delete complete-ride

notify pgrst, 'reload schema';
