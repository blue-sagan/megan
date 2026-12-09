create table if not exists public.megan_platform_skills (
  id text primary key check (char_length(id) between 1 and 512),
  name text not null check (char_length(trim(name)) between 1 and 120),
  category text not null default 'general' check (char_length(category) between 1 and 120),
  description text not null default '' check (char_length(description) <= 2000),
  source_uri text not null unique check (char_length(source_uri) <= 2048),
  skill_markdown text not null,
  enabled boolean not null default true,
  updated_at timestamptz not null default now()
);

create index if not exists megan_platform_skills_enabled_name_idx
  on public.megan_platform_skills (enabled, name);

create index if not exists megan_platform_skills_category_idx
  on public.megan_platform_skills (category, name);

alter table public.megan_platform_skills enable row level security;

drop policy if exists "authenticated users read platform skills" on public.megan_platform_skills;
create policy "authenticated users read platform skills"
  on public.megan_platform_skills
  for select to authenticated
  using (enabled = true);

revoke all on table public.megan_platform_skills from anon, public;
grant select on table public.megan_platform_skills to authenticated;
