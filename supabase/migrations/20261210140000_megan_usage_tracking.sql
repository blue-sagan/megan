create table if not exists public.megan_usage_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid references public.megan_conversations(id) on delete set null,
  provider text not null,
  model text not null,
  profile text,
  input_tokens bigint not null default 0 check (input_tokens >= 0),
  output_tokens bigint not null default 0 check (output_tokens >= 0),
  created_at timestamptz not null default now()
);

create index if not exists megan_usage_events_user_created_idx
  on public.megan_usage_events(user_id, created_at desc);

alter table public.megan_usage_events enable row level security;
drop policy if exists "users own usage events" on public.megan_usage_events;
create policy "users own usage events" on public.megan_usage_events
  for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
revoke all on table public.megan_usage_events from anon;
grant select, insert on table public.megan_usage_events to authenticated;

create table if not exists public.megan_usage_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  monthly_token_budget bigint check (monthly_token_budget is null or monthly_token_budget between 1000 and 1000000000),
  updated_at timestamptz not null default now()
);

alter table public.megan_usage_preferences enable row level security;
drop policy if exists "users own usage preferences" on public.megan_usage_preferences;
create policy "users own usage preferences" on public.megan_usage_preferences
  for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
revoke all on table public.megan_usage_preferences from anon;
grant select, insert, update on table public.megan_usage_preferences to authenticated;
