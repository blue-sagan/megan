
create table if not exists public.megan_composio_sessions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  session_id text not null unique check (char_length(session_id) between 8 and 160),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.megan_composio_sessions enable row level security;
revoke all on public.megan_composio_sessions from anon;
grant select, insert, update, delete on public.megan_composio_sessions to authenticated;

drop policy if exists "Users manage their own Composio sessions" on public.megan_composio_sessions;
create policy "Users manage their own Composio sessions"
  on public.megan_composio_sessions
  for all
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
