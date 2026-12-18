create table if not exists public.conversation_threads (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null default 'New conversation',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.conversation_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  thread_id uuid references public.conversation_threads(id) on delete cascade,
  role text not null check (role in ('user', 'assistant', 'system')),
  content text not null check (char_length(content) <= 20000),
  created_at timestamptz not null default now()
);

create table if not exists public.memory_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  content text not null check (char_length(trim(content)) between 1 and 4000),
  memory_type text not null default 'fact' check (memory_type in ('fact', 'preference', 'instruction', 'project', 'personal')),
  importance smallint not null default 3 check (importance between 1 and 5),
  source text not null default 'user',
  tags text[] not null default '{}',
  search_vector tsvector,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists conversation_threads_user_updated_idx on public.conversation_threads(user_id, updated_at desc);
create index if not exists conversation_messages_thread_created_idx on public.conversation_messages(thread_id, created_at);
create index if not exists conversation_messages_user_created_idx on public.conversation_messages(user_id, created_at desc);
create index if not exists memory_items_user_created_idx on public.memory_items(user_id, created_at desc);
create index if not exists memory_items_search_idx on public.memory_items using gin(search_vector);

alter table public.conversation_threads enable row level security;
alter table public.conversation_messages enable row level security;
alter table public.memory_items enable row level security;

drop policy if exists "Users manage their own conversation threads" on public.conversation_threads;
create policy "Users manage their own conversation threads" on public.conversation_threads
  for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "Users manage their own conversation messages" on public.conversation_messages;
create policy "Users manage their own conversation messages" on public.conversation_messages
  for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "Users can create their own memories" on public.memory_items;
create policy "Users can create their own memories" on public.memory_items
  for insert to authenticated with check (auth.uid() = user_id);

drop policy if exists "Users can read their own memories" on public.memory_items;
create policy "Users can read their own memories" on public.memory_items
  for select to authenticated using (auth.uid() = user_id);

drop policy if exists "Users can update their own memories" on public.memory_items;
create policy "Users can update their own memories" on public.memory_items
  for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "Users can delete their own memories" on public.memory_items;
create policy "Users can delete their own memories" on public.memory_items
  for delete to authenticated using (auth.uid() = user_id);

revoke all on table public.conversation_threads from anon;
revoke all on table public.conversation_messages from anon;
revoke all on table public.memory_items from anon;

grant select, insert, update, delete on table public.conversation_threads to authenticated;
grant select, insert, update, delete on table public.conversation_messages to authenticated;
grant select, insert, update, delete on table public.memory_items to authenticated;
