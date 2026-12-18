
create extension if not exists pgcrypto with schema extensions;

create table public.memory_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  content text not null check (char_length(trim(content)) between 1 and 4000),
  memory_type text not null default 'fact' check (memory_type in ('fact','preference','instruction','project','personal')),
  importance smallint not null default 3 check (importance between 1 and 5),
  source text not null default 'user',
  tags text[] not null default '{}',
  search_vector tsvector generated always as (to_tsvector('english', coalesce(content,''))) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index memory_items_user_created_idx on public.memory_items(user_id, created_at desc);
create index memory_items_search_idx on public.memory_items using gin(search_vector);
alter table public.memory_items enable row level security;
create policy "Users can read their own memories" on public.memory_items for select to authenticated using ((select auth.uid()) = user_id);
create policy "Users can create their own memories" on public.memory_items for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Users can update their own memories" on public.memory_items for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "Users can delete their own memories" on public.memory_items for delete to authenticated using ((select auth.uid()) = user_id);
grant select, insert, update, delete on public.memory_items to authenticated;

create table public.conversation_threads (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  title text not null default 'New conversation',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index conversation_threads_user_updated_idx on public.conversation_threads(user_id, updated_at desc);
alter table public.conversation_threads enable row level security;
create policy "Users manage their own conversation threads" on public.conversation_threads for all to authenticated
using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
grant select, insert, update, delete on public.conversation_threads to authenticated;

create table public.conversation_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  thread_id uuid references public.conversation_threads(id) on delete cascade,
  role text not null check (role in ('user','assistant','system')),
  content text not null check (char_length(content) <= 20000),
  created_at timestamptz not null default now()
);
create index conversation_messages_user_created_idx on public.conversation_messages(user_id, created_at desc);
create index conversation_messages_thread_created_idx on public.conversation_messages(thread_id, created_at);
alter table public.conversation_messages enable row level security;
create policy "Users manage their own conversation messages" on public.conversation_messages for all to authenticated
using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
grant select, insert, update, delete on public.conversation_messages to authenticated;

create or replace function public.search_user_memories(search_query text, result_limit integer default 8)
returns table(id uuid, content text, memory_type text, importance smallint, tags text[], created_at timestamptz)
language sql stable security invoker set search_path = ''
as $$
  select m.id, m.content, m.memory_type, m.importance, m.tags, m.created_at
  from public.memory_items m
  where m.user_id = (select auth.uid())
    and (
      nullif(trim(search_query), '') is null
      or m.search_vector @@ websearch_to_tsquery('english', search_query)
      or m.content ilike '%' || trim(search_query) || '%'
    )
  order by
    case when nullif(trim(search_query), '') is null then 0
         else ts_rank(m.search_vector, websearch_to_tsquery('english', search_query)) end desc,
    m.importance desc,
    m.created_at desc
  limit greatest(1, least(coalesce(result_limit, 8), 20));
$$;
grant execute on function public.search_user_memories(text, integer) to authenticated;
