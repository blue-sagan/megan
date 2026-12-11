-- Megan agentic workspace upgrade.
-- Safe to re-apply: objects, columns, indexes, constraints and policies are guarded.
-- Provider secrets remain in megan_model_credentials.encrypted_secret; the provider_keys
-- compatibility view deliberately excludes encrypted_secret and raw credentials.

begin;

-- Extend the existing encrypted BYOK table instead of creating a parallel key store.
alter table public.megan_model_credentials
  add column if not exists priority_order integer not null default 100,
  add column if not exists is_enabled boolean not null default true,
  add column if not exists last_verified_at timestamptz,
  add column if not exists failure_window_started_at timestamptz;

update public.megan_model_credentials
set is_enabled = enabled
where is_enabled is distinct from enabled;

create unique index if not exists megan_model_credentials_user_display_name_uidx
  on public.megan_model_credentials (user_id, display_name)
  where display_name is not null;

create index if not exists megan_model_credentials_user_priority_idx
  on public.megan_model_credentials (user_id, priority_order, created_at);

create or replace function public.megan_sync_provider_enabled_flags()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.is_enabled := coalesce(new.is_enabled, new.enabled, true);
    new.enabled := new.is_enabled;
  elsif new.enabled is distinct from old.enabled and new.is_enabled is not distinct from old.is_enabled then
    new.is_enabled := new.enabled;
  elsif new.is_enabled is distinct from old.is_enabled and new.enabled is not distinct from old.enabled then
    new.enabled := new.is_enabled;
  elsif new.enabled is distinct from old.enabled and new.is_enabled is distinct from old.is_enabled then
    new.enabled := new.is_enabled;
  end if;
  return new;
end;
$$;

drop trigger if exists megan_sync_provider_enabled_flags on public.megan_model_credentials;
create trigger megan_sync_provider_enabled_flags
before insert or update of enabled, is_enabled on public.megan_model_credentials
for each row execute function public.megan_sync_provider_enabled_flags();

-- Read-only metadata view. It preserves the existing encrypted credential storage and
-- authenticated RLS while never exposing encrypted_secret through this compatibility API.
create or replace view public.provider_keys
with (security_invoker = true)
as
select
  id,
  user_id,
  provider,
  key_hint,
  display_name,
  priority_order,
  (enabled and is_enabled) as is_enabled,
  last_verified_at,
  last_used_at,
  failure_count,
  failure_window_started_at,
  cooldown_until
from public.megan_model_credentials;

grant select on public.provider_keys to authenticated;

-- Project / mission workspaces.
create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  goal_summary text,
  autonomy_mode text not null default 'copilot'
    check (autonomy_mode in ('advisor', 'copilot', 'autopilot')),
  default_model_overrides jsonb not null default '{}'::jsonb
    check (jsonb_typeof(default_model_overrides) = 'object'),
  active_skill_ids uuid[] not null default '{}'::uuid[],
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint projects_id_user_id_key unique (id, user_id)
);

create index if not exists projects_user_updated_idx
  on public.projects (user_id, updated_at desc);

alter table public.megan_conversations
  add column if not exists project_id uuid;

alter table public.megan_memories
  add column if not exists project_id uuid;

create unique index if not exists megan_conversations_id_user_id_uidx
  on public.megan_conversations (id, user_id);

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'megan_conversations_project_user_fkey'
      and conrelid = 'public.megan_conversations'::regclass
  ) then
    alter table public.megan_conversations
      add constraint megan_conversations_project_user_fkey
      foreign key (project_id, user_id)
      references public.projects (id, user_id)
      on delete set null (project_id);
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'megan_memories_project_user_fkey'
      and conrelid = 'public.megan_memories'::regclass
  ) then
    alter table public.megan_memories
      add constraint megan_memories_project_user_fkey
      foreign key (project_id, user_id)
      references public.projects (id, user_id)
      on delete set null (project_id);
  end if;
end;
$$;

create index if not exists megan_conversations_user_project_updated_idx
  on public.megan_conversations (user_id, project_id, updated_at desc);
create index if not exists megan_memories_user_project_created_idx
  on public.megan_memories (user_id, project_id, created_at desc);

-- The scanner caps imported SKILL.md files by UTF-8 bytes at 64 KiB and records review state.
alter table public.megan_skills
  drop constraint if exists megan_skills_skill_markdown_check;
alter table public.megan_skills
  add constraint megan_skills_skill_markdown_agentic_size_check
  check (char_length(skill_markdown) between 1 and 65536);
alter table public.megan_skills
  add column if not exists security_scan_status text not null default 'safe'
    check (security_scan_status in ('safe', 'warning')),
  add column if not exists security_scan_flags text[] not null default '{}'::text[];

-- Autonomous runs and per-step telemetry.
create table if not exists public.agent_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid,
  project_id uuid,
  goal text not null check (char_length(btrim(goal)) between 1 and 8000),
  status text not null default 'planning'
    check (status in ('planning', 'running', 'awaiting_approval', 'completed', 'failed', 'cancelled')),
  plan_json jsonb not null default '{"steps":[]}'::jsonb
    check (jsonb_typeof(plan_json) = 'object'),
  final_summary text,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  constraint agent_runs_id_user_id_key unique (id, user_id),
  constraint agent_runs_conversation_user_fkey
    foreign key (conversation_id, user_id)
    references public.megan_conversations (id, user_id)
    on delete set null (conversation_id),
  constraint agent_runs_project_user_fkey
    foreign key (project_id, user_id)
    references public.projects (id, user_id)
    on delete set null (project_id)
);

create index if not exists agent_runs_user_started_idx
  on public.agent_runs (user_id, started_at desc);
create index if not exists agent_runs_user_status_idx
  on public.agent_runs (user_id, status, started_at desc);
create index if not exists agent_runs_project_started_idx
  on public.agent_runs (project_id, started_at desc);

create table if not exists public.agent_steps (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  step_index integer not null check (step_index between 0 and 7),
  step_type text not null
    check (step_type in ('plan', 'model_call', 'tool_call', 'code_exec', 'memory_write', 'reflection')),
  title text not null check (char_length(btrim(title)) between 1 and 240),
  input_json jsonb not null default '{}'::jsonb,
  output_json jsonb not null default '{}'::jsonb,
  status text not null default 'pending',
  provider text,
  model_id text,
  latency_ms integer check (latency_ms is null or latency_ms >= 0),
  created_at timestamptz not null default now(),
  constraint agent_steps_run_user_fkey
    foreign key (run_id, user_id)
    references public.agent_runs (id, user_id)
    on delete cascade
);

create index if not exists agent_steps_run_created_idx
  on public.agent_steps (run_id, step_index, created_at);
create index if not exists agent_steps_user_created_idx
  on public.agent_steps (user_id, created_at desc);

-- App-level human-in-the-loop policy and pending operations.
create table if not exists public.app_action_policies (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  app_slug text not null check (char_length(btrim(app_slug)) between 1 and 120),
  policy_mode text not null default 'ask_write'
    check (policy_mode in ('ask_all', 'ask_write', 'auto')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint app_action_policies_user_app_key unique (user_id, app_slug)
);

create index if not exists app_action_policies_user_idx
  on public.app_action_policies (user_id, app_slug);

create table if not exists public.pending_tool_calls (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  run_id uuid,
  conversation_id uuid,
  app_slug text not null check (char_length(btrim(app_slug)) between 1 and 120),
  action_name text not null check (char_length(btrim(action_name)) between 1 and 180),
  arguments_json jsonb not null default '{}'::jsonb
    check (jsonb_typeof(arguments_json) = 'object'),
  risk_summary text not null default '',
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'expired')),
  expires_at timestamptz not null default (now() + interval '15 minutes'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint pending_tool_calls_run_user_fkey
    foreign key (run_id, user_id)
    references public.agent_runs (id, user_id)
    on delete set null (run_id),
  constraint pending_tool_calls_conversation_user_fkey
    foreign key (conversation_id, user_id)
    references public.megan_conversations (id, user_id)
    on delete set null (conversation_id)
);

create index if not exists pending_tool_calls_user_status_expiry_idx
  on public.pending_tool_calls (user_id, status, expires_at);
create index if not exists pending_tool_calls_run_idx
  on public.pending_tool_calls (run_id) where run_id is not null;

-- Scheduled autonomous routines.
create table if not exists public.scheduled_routines (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  cron_expr text not null check (char_length(btrim(cron_expr)) between 1 and 120),
  timezone text not null default 'UTC',
  prompt text not null check (char_length(btrim(prompt)) between 1 and 8000),
  is_enabled boolean not null default true,
  last_run_at timestamptz,
  next_run_at timestamptz,
  last_status text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint scheduled_routines_project_user_fkey
    foreign key (project_id, user_id)
    references public.projects (id, user_id)
    on delete set null (project_id)
);

create index if not exists scheduled_routines_due_idx
  on public.scheduled_routines (next_run_at)
  where is_enabled = true and next_run_at is not null;
create index if not exists scheduled_routines_user_idx
  on public.scheduled_routines (user_id, created_at desc);

-- Detailed usage events and persisted video generation jobs.
create table if not exists public.usage_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid,
  run_id uuid,
  task_profile text,
  provider text not null,
  model_id text not null,
  is_fallback boolean not null default false,
  prompt_tokens integer not null default 0 check (prompt_tokens >= 0),
  completion_tokens integer not null default 0 check (completion_tokens >= 0),
  estimated_cost_usd numeric(10,6),
  latency_ms integer check (latency_ms is null or latency_ms >= 0),
  created_at timestamptz not null default now(),
  constraint usage_logs_run_user_fkey
    foreign key (run_id, user_id)
    references public.agent_runs (id, user_id)
    on delete set null (run_id),
  constraint usage_logs_conversation_user_fkey
    foreign key (conversation_id, user_id)
    references public.megan_conversations (id, user_id)
    on delete set null (conversation_id)
);

create index if not exists usage_logs_user_created_idx
  on public.usage_logs (user_id, created_at desc);
create index if not exists usage_logs_run_idx
  on public.usage_logs (run_id) where run_id is not null;
create index if not exists usage_logs_provider_created_idx
  on public.usage_logs (user_id, provider, created_at desc);

create table if not exists public.video_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('agnes', 'modelscope')),
  model_id text not null,
  prompt text not null check (char_length(btrim(prompt)) between 1 and 8000),
  duration_sec integer check (duration_sec is null or duration_sec between 1 and 600),
  resolution text,
  external_job_id text,
  status text not null default 'queued',
  video_url text,
  thumbnail_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists video_jobs_user_created_idx
  on public.video_jobs (user_id, created_at desc);
create index if not exists video_jobs_user_status_idx
  on public.video_jobs (user_id, status, created_at desc);
create unique index if not exists video_jobs_provider_external_job_uidx
  on public.video_jobs (user_id, provider, external_job_id)
  where external_job_id is not null;

-- Tenant-owned data must always be filtered by auth.uid(), including telemetry tables.
alter table public.projects enable row level security;
alter table public.agent_runs enable row level security;
alter table public.agent_steps enable row level security;
alter table public.app_action_policies enable row level security;
alter table public.pending_tool_calls enable row level security;
alter table public.scheduled_routines enable row level security;
alter table public.usage_logs enable row level security;
alter table public.video_jobs enable row level security;

drop policy if exists projects_user_isolation on public.projects;
create policy projects_user_isolation on public.projects
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists agent_runs_user_isolation on public.agent_runs;
create policy agent_runs_user_isolation on public.agent_runs
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists agent_steps_user_isolation on public.agent_steps;
create policy agent_steps_user_isolation on public.agent_steps
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists app_action_policies_user_isolation on public.app_action_policies;
create policy app_action_policies_user_isolation on public.app_action_policies
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists pending_tool_calls_user_isolation on public.pending_tool_calls;
create policy pending_tool_calls_user_isolation on public.pending_tool_calls
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists scheduled_routines_user_isolation on public.scheduled_routines;
create policy scheduled_routines_user_isolation on public.scheduled_routines
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists usage_logs_user_isolation on public.usage_logs;
create policy usage_logs_user_isolation on public.usage_logs
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists video_jobs_user_isolation on public.video_jobs;
create policy video_jobs_user_isolation on public.video_jobs
  for select to authenticated
  using ((select auth.uid()) = user_id);

-- Authenticated clients can manage personal workspace configuration. Run telemetry,
-- approvals, usage and video rows are written only by the authenticated Worker service role.
grant select, insert, update, delete on public.projects to authenticated;
grant select on public.agent_runs, public.agent_steps to authenticated;
grant select, insert, update, delete on public.app_action_policies to authenticated;
grant select on public.pending_tool_calls to authenticated;
grant select, insert, update, delete on public.scheduled_routines to authenticated;
grant select on public.usage_logs, public.video_jobs to authenticated;

commit;
