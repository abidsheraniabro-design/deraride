-- v1.0.8: fixed-path compressed media buckets + allow voice rows.
--
-- Voice messages store content = null with audio_url set, so the original
-- message_has_content check rejected every voice insert. Allow audio_url too.
alter table public.messages drop constraint if exists message_has_content;
alter table public.messages
  add constraint message_has_content check (
    nullif(trim(content), '') is not null
    or image_url is not null
    or audio_url is not null
  );

-- Fixed-path public buckets for compressed avatars and car photos:
--   avatars/{user_id}/avatar.jpg
--   car-photos/{user_id}/car.jpg
insert into storage.buckets (id, name, public)
values ('avatars', 'avatars', true), ('car-photos', 'car-photos', true)
on conflict (id) do nothing;

drop policy if exists "public read avatars" on storage.objects;
drop policy if exists "owner upload avatars" on storage.objects;
drop policy if exists "owner update avatars" on storage.objects;
drop policy if exists "public read car photos" on storage.objects;
drop policy if exists "owner upload car photos" on storage.objects;
drop policy if exists "owner update car photos" on storage.objects;

create policy "public read avatars" on storage.objects
  for select using (bucket_id = 'avatars');
create policy "owner upload avatars" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "owner update avatars" on storage.objects
  for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "public read car photos" on storage.objects
  for select using (bucket_id = 'car-photos');
create policy "owner upload car photos" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'car-photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "owner update car photos" on storage.objects
  for update to authenticated
  using (bucket_id = 'car-photos' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'car-photos' and (storage.foldername(name))[1] = auth.uid()::text);
