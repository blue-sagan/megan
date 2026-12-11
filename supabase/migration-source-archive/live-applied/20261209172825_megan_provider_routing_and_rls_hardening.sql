
alter table public.megan_model_credentials
  add column if not exists display_name text not null default 'Custom provider',
  add column if not exists base_url text not null default 'https://api.openai.com/v1',
  add column if not exists model_profiles jsonb not null default '{}'::jsonb;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.megan_model_credentials'::regclass
      and conname = 'megan_model_credentials_profiles_object'
  ) then
    alter table public.megan_model_credentials
      add constraint megan_model_credentials_profiles_object
      check (jsonb_typeof(model_profiles) = 'object');
  end if;
end $$;

create index if not exists megan_messages_user_created_idx
  on public.megan_messages (user_id, created_at desc);

alter table public.megan_model_credentials enable row level security;
alter table public.megan_composio_connections enable row level security;
alter table public.megan_conversations enable row level security;
alter table public.megan_messages enable row level security;
alter table public.megan_memories enable row level security;
alter table public.conversation_threads enable row level security;
alter table public.conversation_messages enable row level security;
alter table public.memory_items enable row level security;

drop policy if exists "users own model credentials" on public.megan_model_credentials;
create policy "users own model credentials" on public.megan_model_credentials
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "users own composio connections" on public.megan_composio_connections;
create policy "users own composio connections" on public.megan_composio_connections
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "users own conversations" on public.megan_conversations;
create policy "users own conversations" on public.megan_conversations
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "users own messages" on public.megan_messages;
create policy "users own messages" on public.megan_messages
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.megan_conversations c
      where c.id = conversation_id and c.user_id = (select auth.uid())
    )
  );

drop policy if exists "users own memories" on public.megan_memories;
create policy "users own memories" on public.megan_memories
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users manage their own conversation threads" on public.conversation_threads;
create policy "Users manage their own conversation threads" on public.conversation_threads
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users manage their own conversation messages" on public.conversation_messages;
create policy "Users manage their own conversation messages" on public.conversation_messages
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and (
      thread_id is null
      or exists (
        select 1 from public.conversation_threads t
        where t.id = thread_id and t.user_id = (select auth.uid())
      )
    )
  );

drop policy if exists "Users can create their own memories" on public.memory_items;
create policy "Users can create their own memories" on public.memory_items
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can read their own memories" on public.memory_items;
create policy "Users can read their own memories" on public.memory_items
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own memories" on public.memory_items;
create policy "Users can update their own memories" on public.memory_items
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete their own memories" on public.memory_items;
create policy "Users can delete their own memories" on public.memory_items
  for delete to authenticated
  using ((select auth.uid()) = user_id);

revoke all on table public.megan_model_credentials from anon;
revoke all on table public.megan_composio_connections from anon;
revoke all on table public.megan_conversations from anon;
revoke all on table public.megan_messages from anon;
revoke all on table public.megan_memories from anon;
revoke all on table public.conversation_threads from anon;
revoke all on table public.conversation_messages from anon;
revoke all on table public.memory_items from anon;

grant select, insert, update, delete on table public.megan_model_credentials to authenticated;
grant select, insert, update, delete on table public.megan_composio_connections to authenticated;
grant select, insert, update, delete on table public.megan_conversations to authenticated;
grant select, insert, update, delete on table public.megan_messages to authenticated;
grant select, insert, update, delete on table public.megan_memories to authenticated;
grant select, insert, update, delete on table public.conversation_threads to authenticated;
grant select, insert, update, delete on table public.conversation_messages to authenticated;
grant select, insert, update, delete on table public.memory_items to authenticated;
