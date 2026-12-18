-- Private chat-only attachments. File bytes live in Supabase Storage, not in database rows.
-- No copy, export, or backup job is configured for these objects.
-- The private Storage bucket leaves allowed_mime_types = NULL (no MIME allowlist).
create table if not exists public.megan_chat_storage_usage (
  user_id uuid primary key references auth.users(id) on delete cascade,
  used_bytes bigint not null default 0 check (used_bytes >= 0 and used_bytes <= 73400320),
  updated_at timestamptz not null default now()
);

create table if not exists public.megan_chat_files (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid not null references public.megan_conversations(id) on delete cascade,
  message_id uuid references public.megan_messages(id) on delete set null,
  file_name text not null check (char_length(file_name) between 1 and 180),
  mime_type text not null default 'application/octet-stream' check (char_length(mime_type) between 1 and 200),
  size_bytes bigint not null check (size_bytes between 1 and 73400320),
  part_count integer not null check (part_count between 1 and 5),
  status text not null default 'uploading' check (status in ('uploading','ready')),
  expires_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists megan_chat_files_user_conversation_idx
  on public.megan_chat_files(user_id, conversation_id, created_at desc);
create index if not exists megan_chat_files_expiry_idx
  on public.megan_chat_files(user_id, expires_at)
  where expires_at is not null;

alter table public.megan_chat_storage_usage enable row level security;
alter table public.megan_chat_files enable row level security;

drop policy if exists "Users read their own chat storage usage" on public.megan_chat_storage_usage;
create policy "Users read their own chat storage usage" on public.megan_chat_storage_usage
  for select to authenticated using ((select auth.uid()) = user_id);

drop policy if exists "Users read their own chat attachments" on public.megan_chat_files;
create policy "Users read their own chat attachments" on public.megan_chat_files
  for select to authenticated using ((select auth.uid()) = user_id);

revoke all on public.megan_chat_storage_usage from anon, authenticated;
revoke all on public.megan_chat_files from anon, authenticated;
grant select on public.megan_chat_storage_usage to authenticated;
grant select on public.megan_chat_files to authenticated;
grant all on public.megan_chat_storage_usage to service_role;
grant all on public.megan_chat_files to service_role;

create or replace function public.megan_chat_file_decrement_usage()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.megan_chat_storage_usage
    set used_bytes = greatest(0, used_bytes - old.size_bytes),
        updated_at = now()
    where user_id = old.user_id;
  return old;
end;
$$;
revoke all on function public.megan_chat_file_decrement_usage() from public, anon, authenticated;

drop trigger if exists megan_chat_file_usage_after_delete on public.megan_chat_files;
create trigger megan_chat_file_usage_after_delete
  after delete on public.megan_chat_files
  for each row execute function public.megan_chat_file_decrement_usage();

create or replace function public.megan_reserve_chat_file(
  p_file_id uuid,
  p_conversation_id uuid,
  p_file_name text,
  p_mime_type text,
  p_size_bytes bigint,
  p_part_count integer
)
returns table (file_id uuid, used_bytes bigint, quota_bytes bigint)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_used bigint;
  v_expected_parts integer;
begin
  if v_user_id is null then
    raise exception 'Sign in to attach a file.' using errcode = '28000';
  end if;
  if p_file_id is null or p_conversation_id is null then
    raise exception 'A chat and file identifier are required.' using errcode = '22023';
  end if;
  if p_size_bytes is null or p_size_bytes < 1 or p_size_bytes > 73400320 then
    raise exception 'A chat attachment must be between 1 byte and 70 MB.' using errcode = '22023';
  end if;
  v_expected_parts := ceil(p_size_bytes::numeric / 16777216)::integer;
  if p_part_count is distinct from v_expected_parts or p_part_count not between 1 and 5 then
    raise exception 'Invalid chat attachment chunk layout.' using errcode = '22023';
  end if;
  if p_file_name is null or char_length(p_file_name) not between 1 and 180 then
    raise exception 'Invalid chat attachment filename.' using errcode = '22023';
  end if;
  if p_mime_type is null or char_length(p_mime_type) not between 1 and 200 then
    raise exception 'Invalid chat attachment content type.' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.megan_conversations c
    where c.id = p_conversation_id and c.user_id = v_user_id
  ) then
    raise exception 'Conversation not found.' using errcode = 'P0002';
  end if;

  insert into public.megan_chat_storage_usage(user_id, used_bytes)
    values (v_user_id, 0)
    on conflict (user_id) do nothing;

  select u.used_bytes into v_used
    from public.megan_chat_storage_usage u
    where u.user_id = v_user_id
    for update;

  if v_used + p_size_bytes > 73400320 then
    raise exception 'Your chat storage is full (70 MB). Delete one or more attachments from your chats to free space.' using errcode = 'P0001';
  end if;

  insert into public.megan_chat_files(
    id, user_id, conversation_id, file_name, mime_type, size_bytes, part_count, status, expires_at
  ) values (
    p_file_id, v_user_id, p_conversation_id, p_file_name, p_mime_type,
    p_size_bytes, p_part_count, 'uploading', now() + interval '1 hour'
  );

  update public.megan_chat_storage_usage
    set used_bytes = v_used + p_size_bytes, updated_at = now()
    where user_id = v_user_id;

  return query select p_file_id, v_used + p_size_bytes, 73400320::bigint;
end;
$$;

create or replace function public.megan_finish_chat_file(p_file_id uuid)
returns public.megan_chat_files
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_file public.megan_chat_files;
begin
  if v_user_id is null then
    raise exception 'Sign in to finish this upload.' using errcode = '28000';
  end if;
  update public.megan_chat_files f
    set status = 'ready', expires_at = now() + interval '1 hour'
    where f.id = p_file_id and f.user_id = v_user_id and f.status = 'uploading'
    returning f.* into v_file;
  if not found then
    raise exception 'Chat attachment upload was not found or has expired.' using errcode = 'P0002';
  end if;
  return v_file;
end;
$$;


create or replace function public.megan_link_chat_files(
  p_file_ids uuid[],
  p_conversation_id uuid,
  p_message_id uuid
)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_count integer;
begin
  if v_user_id is null then
    raise exception 'Sign in to link chat attachments.' using errcode = '28000';
  end if;
  if coalesce(cardinality(p_file_ids), 0) = 0 then
    return 0;
  end if;
  if not exists (
    select 1 from public.megan_messages m
    where m.id = p_message_id
      and m.conversation_id = p_conversation_id
      and m.user_id = v_user_id
      and m.role = 'user'
  ) then
    raise exception 'Chat message not found.' using errcode = 'P0002';
  end if;
  select count(*) into v_count
    from public.megan_chat_files f
    where f.id = any(p_file_ids)
      and f.user_id = v_user_id
      and f.conversation_id = p_conversation_id
      and f.status = 'ready'
      and f.message_id is null;
  if v_count <> cardinality(p_file_ids) then
    raise exception 'One or more attachments cannot be linked to this message.' using errcode = 'P0001';
  end if;
  update public.megan_chat_files
    set message_id = p_message_id, expires_at = null
    where id = any(p_file_ids)
      and user_id = v_user_id
      and conversation_id = p_conversation_id
      and status = 'ready'
      and message_id is null;
  return v_count;
end;
$$;

create or replace function public.megan_delete_chat_file(p_file_id uuid)
returns table (used_bytes bigint, quota_bytes bigint)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'Sign in to delete a chat attachment.' using errcode = '28000';
  end if;
  delete from public.megan_chat_files f
    where f.id = p_file_id and f.user_id = v_user_id;
  return query
    select coalesce(u.used_bytes, 0), 73400320::bigint
    from public.megan_chat_storage_usage u
    where u.user_id = v_user_id;
  if not found then
    return query select 0::bigint, 73400320::bigint;
  end if;
end;
$$;

revoke all on function public.megan_reserve_chat_file(uuid, uuid, text, text, bigint, integer) from public, anon;
revoke all on function public.megan_finish_chat_file(uuid) from public, anon;
revoke all on function public.megan_delete_chat_file(uuid) from public, anon;
revoke all on function public.megan_link_chat_files(uuid[], uuid, uuid) from public, anon;
grant execute on function public.megan_reserve_chat_file(uuid, uuid, text, text, bigint, integer) to authenticated;
grant execute on function public.megan_finish_chat_file(uuid) to authenticated;
grant execute on function public.megan_delete_chat_file(uuid) to authenticated;
grant execute on function public.megan_link_chat_files(uuid[], uuid, uuid) to authenticated;

-- Storage object access is isolated to the authenticated user's top-level folder.
drop policy if exists "Users read their own Megan chat file objects" on storage.objects;
create policy "Users read their own Megan chat file objects"
  on storage.objects for select to authenticated
  using (bucket_id = 'megan-chat-files' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "Users upload their own Megan chat file objects" on storage.objects;
create policy "Users upload their own Megan chat file objects"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'megan-chat-files' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "Users replace their own Megan chat file objects" on storage.objects;
create policy "Users replace their own Megan chat file objects"
  on storage.objects for update to authenticated
  using (bucket_id = 'megan-chat-files' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'megan-chat-files' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "Users delete their own Megan chat file objects" on storage.objects;
create policy "Users delete their own Megan chat file objects"
  on storage.objects for delete to authenticated
  using (bucket_id = 'megan-chat-files' and (storage.foldername(name))[1] = (select auth.uid())::text);
