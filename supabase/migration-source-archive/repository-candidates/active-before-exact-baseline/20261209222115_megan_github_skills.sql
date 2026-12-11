create table if not exists public.megan_skills (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 100),
  description text not null default '' check (char_length(description) <= 500),
  source_url text not null check (char_length(source_url) <= 2048),
  skill_markdown text not null check (char_length(skill_markdown) between 1 and 30000),
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint megan_skills_user_source_key unique (user_id, source_url)
);

create index if not exists megan_skills_user_enabled_idx
  on public.megan_skills (user_id, enabled, created_at desc);

alter table public.megan_skills enable row level security;

drop policy if exists "users manage their own skills" on public.megan_skills;
create policy "users manage their own skills" on public.megan_skills
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

revoke all on table public.megan_skills from anon;
grant select, insert, update, delete on table public.megan_skills to authenticated;
