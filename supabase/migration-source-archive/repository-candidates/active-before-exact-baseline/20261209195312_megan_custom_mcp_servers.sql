create table if not exists public.megan_mcp_servers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  endpoint text not null check (char_length(endpoint) <= 2048),
  encrypted_secret text not null default '',
  key_hint text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, endpoint)
);
alter table public.megan_mcp_servers enable row level security;
create policy "Users manage their own MCP servers" on public.megan_mcp_servers
  for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create index if not exists megan_mcp_servers_user_id_idx on public.megan_mcp_servers(user_id);
