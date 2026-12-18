
create table if not exists public.megan_composio_pending_actions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  tool_slug text not null check (char_length(tool_slug) between 3 and 120),
  tool_arguments jsonb not null default '{}'::jsonb check (jsonb_typeof(tool_arguments) = 'object'),
  description text not null default '' check (char_length(description) <= 1000),
  status text not null default 'pending' check (status in ('pending','executing','completed','failed','cancelled')),
  expires_at timestamptz not null default (now() + interval '10 minutes'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists megan_composio_pending_actions_user_status_idx
  on public.megan_composio_pending_actions (user_id, status, expires_at);

alter table public.megan_composio_pending_actions enable row level security;
revoke all on public.megan_composio_pending_actions from anon;
grant select, insert, update, delete on public.megan_composio_pending_actions to authenticated;

drop policy if exists "Users manage their own Composio pending actions" on public.megan_composio_pending_actions;
create policy "Users manage their own Composio pending actions"
  on public.megan_composio_pending_actions
  for all
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
