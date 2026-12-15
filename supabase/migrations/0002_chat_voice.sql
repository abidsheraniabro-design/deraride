-- Voice messages in ride chat.
-- message_type stays 'text' for existing rows; voice rows carry audio_url and
-- audio_duration (seconds) and leave content empty.

alter table public.messages add column if not exists audio_url text;
alter table public.messages add column if not exists audio_duration numeric;
alter table public.messages add column if not exists message_type text default 'text';

-- chat-voice storage bucket (public read, authenticated upload)
insert into storage.buckets (id, name, public)
values ('chat-voice', 'chat-voice', true)
on conflict (id) do nothing;

drop policy if exists "Public read chat-voice" on storage.objects;
drop policy if exists "Auth upload chat-voice" on storage.objects;

create policy "Public read chat-voice" on storage.objects
  for select using (bucket_id = 'chat-voice');

create policy "Auth upload chat-voice" on storage.objects
  for insert to authenticated with check (bucket_id = 'chat-voice');
