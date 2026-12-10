-- Megan agentic workspace foundation. Additive and re-runnable.
-- Encrypted provider secrets remain in megan_model_credentials and are never copied here.

alter table public.megan_model_credentials
  add column if not exists priority_order integer not null default 100,
  add column if not exists last_verified_at timestamptz,
  add column if not exists last_failure_at timestamptz,
  add column if not exists failure_window_started_at timestamptz;

create table if not exists public.provider_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  credential_id uuid not null unique references public.megan_model_credentials(id) on delete cascade,
  provider text not null,
  key_hint text,
  display_name text,
  priority_order integer not null default 100,
  is_enabled boolean not null default true,
  last_verified_at timestamptz,
  last_used_at timestamptz,
  failure_count integer not null default 0 check (failure_count >= 0),
  cooldown_until timestamptz,
  last_failure_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint provider_keys_user_provider_key unique (user_id, provider)
);

create unique index if not exists provider_keys_user_display_name_unique
  on public.provider_keys(user_id, display_name)
  where display_name is not null;

create index if not exists provider_keys_user_routing_order_idx
  on public.provider_keys(user_id, is_enabled, priority_order, last_used_at);

insert into public.provider_keys (
  user_id, credential_id, provider, key_hint, display_name, priority_order,
  is_enabled, last_verified_at, last_used_at, failure_count, cooldown_until,
  last_failure_at, created_at, updated_at
)
select
  c.user_id, c.id, c.provider, c.key_hint, nullif(c.display_name, ''), c.priority_order,
  c.enabled, c.last_verified_at, c.last_used_at, c.failure_count, c.cooldown_until,
  c.last_failure_at, c.created_at, coalesce(c.updated_at, now())
from public.megan_model_credentials c
on conflict (user_id, provider) do update set
  credential_id = excluded.credential_id,
  key_hint = excluded.key_hint,
  display_name = excluded.display_name,
  priority_order = excluded.priority_order,
  is_enabled = excluded.is_enabled,
  last_verified_at = excluded.last_verified_at,
  last_used_at = excluded.last_used_at,
  failure_count = excluded.failure_count,
  cooldown_until = excluded.cooldown_until,
  last_failure_at = excluded.last_failure_at,
  updated_at = now();

create or replace function public.sync_provider_key_metadata()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    delete from public.provider_keys where credential_id = old.id;
    return old;
  end if;

  -- A service-side owner/provider change must not leave stale metadata visible to the previous tenant.
  delete from public.provider_keys where credential_id = new.id;

  insert into public.provider_keys (
    user_id, credential_id, provider, key_hint, display_name, priority_order,
    is_enabled, last_verified_at, last_used_at, failure_count, cooldown_until,
    last_failure_at, created_at, updated_at
  ) values (
    new.user_id, new.id, new.provider, new.key_hint, nullif(new.display_name, ''),
    coalesce(new.priority_order, 100), coalesce(new.enabled, true), new.last_verified_at,
    new.last_used_at, coalesce(new.failure_count, 0), new.cooldown_until,
    new.last_failure_at, coalesce(new.created_at, now()), coalesce(new.updated_at, now())
  )
  on conflict (user_id, provider) do update set
    credential_id = excluded.credential_id,
    key_hint = excluded.key_hint,
    display_name = excluded.display_name,
    priority_order = excluded.priority_order,
    is_enabled = excluded.is_enabled,
    last_verified_at = excluded.last_verified_at,
    last_used_at = excluded.last_used_at,
    failure_count = excluded.failure_count,
    cooldown_until = excluded.cooldown_until,
    last_failure_at = excluded.last_failure_at,
    updated_at = now();
  return new;
end;
$$;

drop trigger if exists megan_sync_provider_key_metadata on public.megan_model_credentials;
create trigger megan_sync_provider_key_metadata
after insert or update or delete on public.megan_model_credentials
for each row execute function public.sync_provider_key_metadata();

create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 160),
  goal_summary text not null default '',
  autonomy_mode text not null default 'copilot'
    check (autonomy_mode in ('advisor', 'copilot', 'autopilot')),
  default_model_overrides jsonb not null default '{}'::jsonb
    check (jsonb_typeof(default_model_overrides) = 'object'),
  active_skill_ids uuid[] not null default '{}'::uuid[],
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint projects_id_user_unique unique (id, user_id)
);

create index if not exists projects_user_updated_idx
  on public.projects(user_id, updated_at desc);

alter table public.megan_conversations
  add column if not exists project_id uuid references public.projects(id) on delete set null;

alter table public.megan_memories
  add column if not exists project_id uuid references public.projects(id) on delete set null;

create index if not exists megan_conversations_user_project_updated_idx
  on public.megan_conversations(user_id, project_id, updated_at desc);

create index if not exists megan_memories_user_project_created_idx
  on public.megan_memories(user_id, project_id, created_at desc);

create or replace function public.enforce_megan_project_owner()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.project_id is not null and not exists (
    select 1 from public.projects p
    where p.id = new.project_id and p.user_id = new.user_id
  ) then
    raise exception 'Project does not belong to this user.' using errcode = '23503';
  end if;
  return new;
end;
$$;

drop trigger if exists megan_conversation_project_owner on public.megan_conversations;
create trigger megan_conversation_project_owner
before insert or update of project_id, user_id on public.megan_conversations
for each row execute function public.enforce_megan_project_owner();

drop trigger if exists megan_memory_project_owner on public.megan_memories;
create trigger megan_memory_project_owner
before insert or update of project_id, user_id on public.megan_memories
for each row execute function public.enforce_megan_project_owner();

create table if not exists public.agent_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid references public.megan_conversations(id) on delete set null,
  project_id uuid references public.projects(id) on delete set null,
  goal text not null check (char_length(btrim(goal)) between 1 and 12000),
  status text not null default 'planning'
    check (status in ('planning', 'running', 'awaiting_approval', 'completed', 'failed', 'cancelled')),
  plan_json jsonb not null default '{"steps":[]}'::jsonb,
  final_summary text,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  constraint agent_runs_id_user_unique unique (id, user_id)
);

create index if not exists agent_runs_user_started_idx
  on public.agent_runs(user_id, started_at desc);

create index if not exists agent_runs_project_started_idx
  on public.agent_runs(project_id, started_at desc);

create table if not exists public.agent_steps (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  step_index integer not null check (step_index between 0 and 7),
  step_type text not null
    check (step_type in ('plan', 'model_call', 'tool_call', 'code_exec', 'memory_write', 'reflection')),
  title text not null check (char_length(title) between 1 and 240),
  input_json jsonb not null default '{}'::jsonb,
  output_json jsonb,
  status text not null default 'pending'
    check (status in ('pending', 'running', 'awaiting_approval', 'completed', 'failed', 'skipped')),
  provider text,
  model_id text,
  latency_ms integer check (latency_ms is null or latency_ms >= 0),
  created_at timestamptz not null default now(),
  constraint agent_steps_run_user_fkey
    foreign key (run_id, user_id) references public.agent_runs(id, user_id) on delete cascade,
  constraint agent_steps_run_index_unique unique (run_id, step_index)
);

create index if not exists agent_steps_user_run_created_idx
  on public.agent_steps(user_id, run_id, created_at);

create table if not exists public.app_action_policies (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  app_slug text not null check (app_slug ~ '^[a-z0-9][a-z0-9_-]{0,79}$'),
  policy_mode text not null default 'ask_write'
    check (policy_mode in ('ask_all', 'ask_write', 'auto')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint app_action_policies_user_app_unique unique (user_id, app_slug)
);

create table if not exists public.pending_tool_calls (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  run_id uuid not null,
  conversation_id uuid references public.megan_conversations(id) on delete set null,
  step_index integer not null check (step_index between 0 and 7),
  app_slug text not null,
  action_name text not null,
  arguments_json jsonb not null default '{}'::jsonb,
  risk_summary text not null default '',
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'expired')),
  expires_at timestamptz not null default (now() + interval '15 minutes'),
  decided_at timestamptz,
  result_json jsonb,
  created_at timestamptz not null default now(),
  constraint pending_tool_calls_run_user_fkey
    foreign key (run_id, user_id) references public.agent_runs(id, user_id) on delete cascade
);

create index if not exists pending_tool_calls_user_pending_idx
  on public.pending_tool_calls(user_id, status, expires_at);

create index if not exists pending_tool_calls_run_step_idx
  on public.pending_tool_calls(run_id, step_index);

create table if not exists public.scheduled_routines (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  name text not null check (char_length(btrim(name)) between 1 and 160),
  cron_expr text not null check (char_length(cron_expr) between 9 and 120),
  timezone text not null default 'UTC',
  prompt text not null check (char_length(btrim(prompt)) between 1 and 12000),
  is_enabled boolean not null default true,
  last_run_at timestamptz,
  next_run_at timestamptz,
  locked_until timestamptz,
  last_status text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists scheduled_routines_due_idx
  on public.scheduled_routines(next_run_at, locked_until)
  where is_enabled = true;

create index if not exists scheduled_routines_user_updated_idx
  on public.scheduled_routines(user_id, updated_at desc);

create table if not exists public.usage_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid references public.megan_conversations(id) on delete set null,
  run_id uuid,
  task_profile text,
  provider text not null,
  model_id text not null,
  is_fallback boolean not null default false,
  prompt_tokens integer not null default 0 check (prompt_tokens >= 0),
  completion_tokens integer not null default 0 check (completion_tokens >= 0),
  estimated_cost_usd numeric(10,6) check (estimated_cost_usd is null or estimated_cost_usd >= 0),
  latency_ms integer check (latency_ms is null or latency_ms >= 0),
  created_at timestamptz not null default now(),
  constraint usage_logs_run_user_fkey
    foreign key (run_id, user_id) references public.agent_runs(id, user_id) on delete set null (run_id)
);

create index if not exists usage_logs_user_created_idx
  on public.usage_logs(user_id, created_at desc);

create index if not exists usage_logs_run_created_idx
  on public.usage_logs(run_id, created_at desc);

create table if not exists public.video_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('agnes', 'modelscope')),
  model_id text not null,
  prompt text not null check (char_length(btrim(prompt)) between 1 and 12000),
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
  on public.video_jobs(user_id, created_at desc);

-- Conversations, memories, runs, and routines cannot be assigned to another tenant's project.
create or replace function public.enforce_agent_run_ownership()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.project_id is not null and not exists (
    select 1 from public.projects p
    where p.id = new.project_id and p.user_id = new.user_id
  ) then
    raise exception 'Project does not belong to this user.' using errcode = '23503';
  end if;
  if new.conversation_id is not null and not exists (
    select 1 from public.megan_conversations c
    where c.id = new.conversation_id and c.user_id = new.user_id
  ) then
    raise exception 'Conversation does not belong to this user.' using errcode = '23503';
  end if;
  return new;
end;
$$;

drop trigger if exists agent_runs_tenant_ownership on public.agent_runs;
create trigger agent_runs_tenant_ownership
before insert or update of project_id, conversation_id, user_id on public.agent_runs
for each row execute function public.enforce_agent_run_ownership();

drop trigger if exists scheduled_routines_project_owner on public.scheduled_routines;
create trigger scheduled_routines_project_owner
before insert or update of project_id, user_id on public.scheduled_routines
for each row execute function public.enforce_megan_project_owner();

create or replace function public.enforce_agent_reference_ownership()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.conversation_id is not null and not exists (
    select 1 from public.megan_conversations c
    where c.id = new.conversation_id and c.user_id = new.user_id
  ) then
    raise exception 'Conversation does not belong to this user.' using errcode = '23503';
  end if;
  if new.run_id is not null and not exists (
    select 1 from public.agent_runs r
    where r.id = new.run_id and r.user_id = new.user_id
  ) then
    raise exception 'Agent run does not belong to this user.' using errcode = '23503';
  end if;
  return new;
end;
$$;

drop trigger if exists pending_tool_calls_tenant_ownership on public.pending_tool_calls;
create trigger pending_tool_calls_tenant_ownership
before insert or update of conversation_id, user_id, run_id on public.pending_tool_calls
for each row execute function public.enforce_agent_reference_ownership();

drop trigger if exists usage_logs_tenant_ownership on public.usage_logs;
create trigger usage_logs_tenant_ownership
before insert or update of conversation_id, user_id, run_id on public.usage_logs
for each row execute function public.enforce_agent_reference_ownership();


create or replace function public.enforce_project_skill_ownership()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $
begin
  if coalesce(cardinality(new.active_skill_ids), 0) > 100 then
    raise exception 'A project may select at most 100 skills.' using errcode = '23514';
  end if;
  if coalesce(cardinality(new.active_skill_ids), 0) > 0 and exists (
    select 1
    from unnest(new.active_skill_ids) as selected(skill_id)
    where not exists (
      select 1
      from public.megan_skills s
      where s.id = selected.skill_id
        and s.user_id = new.user_id
        and s.enabled = true
    )
  ) then
    raise exception 'Every selected project skill must be enabled and belong to this user.' using errcode = '23503';
  end if;
  return new;
end;
$;

drop trigger if exists projects_skill_ownership on public.projects;
create trigger projects_skill_ownership
before insert or update of active_skill_ids, user_id on public.projects
for each row execute function public.enforce_project_skill_ownership();

create or replace function public.remove_deleted_skill_from_projects()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $
begin
  update public.projects
  set active_skill_ids = array_remove(active_skill_ids, old.id),
      updated_at = now()
  where user_id = old.user_id and old.id = any(active_skill_ids);
  return old;
end;
$;

drop trigger if exists megan_skill_project_detach on public.megan_skills;
create trigger megan_skill_project_detach
after delete on public.megan_skills
for each row execute function public.remove_deleted_skill_from_projects();

-- All agent-facing tables use authenticated tenant-scoped policies. Provider keys expose metadata only.
alter table public.provider_keys enable row level security;
alter table public.projects enable row level security;
alter table public.agent_runs enable row level security;
alter table public.agent_steps enable row level security;
alter table public.app_action_policies enable row level security;
alter table public.pending_tool_calls enable row level security;
alter table public.scheduled_routines enable row level security;
alter table public.usage_logs enable row level security;
alter table public.video_jobs enable row level security;

drop policy if exists provider_keys_select_own on public.provider_keys;
create policy provider_keys_select_own on public.provider_keys
  for select to authenticated using ((select auth.uid()) = user_id);

drop policy if exists projects_manage_own on public.projects;
create policy projects_manage_own on public.projects
  for all to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists agent_runs_manage_own on public.agent_runs;
create policy agent_runs_manage_own on public.agent_runs
  for all to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists agent_steps_manage_own on public.agent_steps;
create policy agent_steps_manage_own on public.agent_steps
  for all to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists app_action_policies_manage_own on public.app_action_policies;
create policy app_action_policies_manage_own on public.app_action_policies
  for all to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists pending_tool_calls_manage_own on public.pending_tool_calls;
create policy pending_tool_calls_manage_own on public.pending_tool_calls
  for all to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists scheduled_routines_manage_own on public.scheduled_routines;
create policy scheduled_routines_manage_own on public.scheduled_routines
  for all to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists usage_logs_read_own on public.usage_logs;
create policy usage_logs_read_own on public.usage_logs
  for select to authenticated using ((select auth.uid()) = user_id);

drop policy if exists usage_logs_insert_own on public.usage_logs;
create policy usage_logs_insert_own on public.usage_logs
  for insert to authenticated with check ((select auth.uid()) = user_id);

drop policy if exists video_jobs_manage_own on public.video_jobs;
create policy video_jobs_manage_own on public.video_jobs
  for all to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

revoke all on table public.provider_keys, public.projects, public.agent_runs, public.agent_steps,
  public.app_action_policies, public.pending_tool_calls, public.scheduled_routines,
  public.usage_logs, public.video_jobs from anon;

grant select on table public.provider_keys to authenticated;
grant select, insert, update, delete on table public.projects, public.agent_runs, public.agent_steps,
  public.app_action_policies, public.pending_tool_calls, public.scheduled_routines, public.video_jobs to authenticated;
grant select, insert on table public.usage_logs to authenticated;
grant all on table public.provider_keys, public.projects, public.agent_runs, public.agent_steps,
  public.app_action_policies, public.pending_tool_calls, public.scheduled_routines,
  public.usage_logs, public.video_jobs to service_role;

create or replace function public.megan_claim_due_scheduled_routines(p_limit integer default 10)
returns setof public.scheduled_routines
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  return query
  with due as (
    select r.id
    from public.scheduled_routines r
    where r.is_enabled = true
      and r.next_run_at is not null
      and r.next_run_at <= now()
      and (r.locked_until is null or r.locked_until <= now())
    order by r.next_run_at asc
    for update skip locked
    limit least(greatest(coalesce(p_limit, 10), 1), 50)
  )
  update public.scheduled_routines r
  set locked_until = now() + interval '10 minutes',
      updated_at = now()
  from due
  where r.id = due.id
  returning r.*;
end;
$$;

revoke all on function public.megan_claim_due_scheduled_routines(integer) from public, anon, authenticated;
grant execute on function public.megan_claim_due_scheduled_routines(integer) to service_role;

-- Expand imported skill storage to the scanner's UTF-8 64 KiB limit.
alter table public.megan_skills
  drop constraint if exists megan_skills_skill_markdown_check;
alter table public.megan_skills
  add constraint megan_skills_skill_markdown_check
  check (char_length(skill_markdown) >= 1 and char_length(skill_markdown) <= 65536);

-- Enforce tenant matching on routine, usage, and video references through their user-scoped foreign keys.

revoke execute on function public.sync_provider_key_metadata() from public, anon, authenticated;
revoke execute on function public.enforce_megan_project_owner() from public, anon, authenticated;
revoke execute on function public.enforce_agent_run_ownership() from public, anon, authenticated;
revoke execute on function public.enforce_agent_reference_ownership() from public, anon, authenticated;

revoke execute on function public.enforce_project_skill_ownership() from public, anon, authenticated;
revoke execute on function public.remove_deleted_skill_from_projects() from public, anon, authenticated;
