create table if not exists public.megan_composio_credentials (
  user_id uuid primary key references auth.users(id) on delete cascade,
  encrypted_secret text not null,
  key_hint text not null default '',
  updated_at timestamptz not null default now()
);

alter table public.megan_composio_credentials enable row level security;
revoke all on public.megan_composio_credentials from anon;
grant select, insert, update, delete on public.megan_composio_credentials to authenticated;

drop policy if exists "Users manage their own Composio credentials" on public.megan_composio_credentials;
create policy "Users manage their own Composio credentials"
  on public.megan_composio_credentials
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
