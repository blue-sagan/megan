create extension if not exists pgcrypto;
create table if not exists public.megan_conversations (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 title text not null default 'New conversation',
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index if not exists megan_conversations_user_updated_idx on public.megan_conversations(user_id,updated_at desc);
create table if not exists public.megan_messages (
 id uuid primary key default gen_random_uuid(),
 conversation_id uuid not null references public.megan_conversations(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 role text not null check(role in ('user','assistant','system')),
 content text not null,
 model text,
 created_at timestamptz not null default now()
);
create index if not exists megan_messages_conversation_created_idx on public.megan_messages(conversation_id,created_at);
create table if not exists public.megan_memories (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 content text not null,
 category text not null default 'general',
 importance smallint not null default 3 check(importance between 1 and 5),
 search_vector tsvector generated always as (to_tsvector('english',coalesce(content,''))) stored,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index if not exists megan_memories_user_idx on public.megan_memories(user_id);
create index if not exists megan_memories_search_idx on public.megan_memories using gin(search_vector);
create table if not exists public.megan_model_credentials (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 provider text not null,
 encrypted_secret text not null,
 key_hint text,
 enabled boolean not null default true,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(user_id,provider)
);
create table if not exists public.megan_composio_connections (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 composio_account_id text not null,
 app_name text not null,
 status text not null default 'pending',
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(user_id,composio_account_id)
);
alter table public.megan_conversations enable row level security;
alter table public.megan_messages enable row level security;
alter table public.megan_memories enable row level security;
alter table public.megan_model_credentials enable row level security;
alter table public.megan_composio_connections enable row level security;
drop policy if exists "users own conversations" on public.megan_conversations;
create policy "users own conversations" on public.megan_conversations for all to authenticated using(auth.uid()=user_id) with check(auth.uid()=user_id);
drop policy if exists "users own messages" on public.megan_messages;
create policy "users own messages" on public.megan_messages for all to authenticated using(auth.uid()=user_id) with check(auth.uid()=user_id);
drop policy if exists "users own memories" on public.megan_memories;
create policy "users own memories" on public.megan_memories for all to authenticated using(auth.uid()=user_id) with check(auth.uid()=user_id);
drop policy if exists "users own model credentials" on public.megan_model_credentials;
create policy "users own model credentials" on public.megan_model_credentials for all to authenticated using(auth.uid()=user_id) with check(auth.uid()=user_id);
drop policy if exists "users own composio connections" on public.megan_composio_connections;
create policy "users own composio connections" on public.megan_composio_connections for all to authenticated using(auth.uid()=user_id) with check(auth.uid()=user_id);
grant select,insert,update,delete on public.megan_conversations,public.megan_messages,public.megan_memories,public.megan_model_credentials,public.megan_composio_connections to authenticated;
