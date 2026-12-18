create table if not exists public.megan_composio_policies (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  toolkit_slug text not null,
  policy text not null default 'ask' check (policy in ('ask', 'read_only_auto', 'full_auto')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint megan_composio_policies_user_toolkit_key unique (user_id, toolkit_slug)
);

alter table public.megan_composio_policies enable row level security;
drop policy if exists "users own composio policies" on public.megan_composio_policies;
create policy "users own composio policies" on public.megan_composio_policies
  for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
revoke all on table public.megan_composio_policies from anon;
grant select, insert, update, delete on table public.megan_composio_policies to authenticated;
