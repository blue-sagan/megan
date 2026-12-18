-- Megan autonomous desktop agent: capability-aware devices, task conversations,
-- execution steps, live progress and approvals.
--
-- Safe to apply over the existing execution engine. Every change is additive:
-- existing rows keep working, new columns get defaults, and policies are additive.

-- === Devices ==================================================================
alter table public.megan_execution_devices
  add column if not exists permission_scopes jsonb not null default '[]'::jsonb,
  add column if not exists agent_version text,
  add column if not exists os_version text,
  add column if not exists capabilities jsonb not null default '{}'::jsonb,
  add column if not exists last_heartbeat_at timestamptz,
  add column if not exists status_detail text;

create index if not exists megan_execution_devices_seen_idx
  on public.megan_execution_devices(user_id, last_seen_at desc);

-- === Task conversations =======================================================
-- Every desktop task runs inside its own conversation. The legacy `conversation_id`
-- column holds a reference to megan_conversations; `task_conversation_id` is the
-- dedicated thread so a task can be revisited and continued.
create table if not exists public.megan_task_conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  execution_id uuid references public.megan_execution_jobs(id) on delete cascade,
  conversation_id uuid references public.megan_conversations(id) on delete set null,
  title text not null check (char_length(title) between 1 and 200),
  status text not null default 'active'
    check (status in ('active','paused','completed','cancelled','failed')),
  last_activity_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists megan_task_conversations_user_idx
  on public.megan_task_conversations(user_id, last_activity_at desc);
create index if not exists megan_task_conversations_execution_idx
  on public.megan_task_conversations(execution_id);
create index if not exists megan_task_conversations_conversation_idx
  on public.megan_task_conversations(conversation_id);

alter table public.megan_task_conversations enable row level security;
grant select, insert, update, delete on public.megan_task_conversations to authenticated;
grant all on public.megan_task_conversations to service_role;

drop policy if exists "Users manage own task conversations" on public.megan_task_conversations;
create policy "Users manage own task conversations" on public.megan_task_conversations
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- === Execution steps ==========================================================
-- Ordered, append-only audit trail for every tool or model step of a task.
create table if not exists public.megan_execution_steps (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.megan_execution_jobs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  step_index integer not null check (step_index >= 0),
  action text not null,
  label text,
  risk text not null default 'routine' check (risk in ('routine','sensitive')),
  status text not null default 'pending'
    check (status in ('pending','awaiting_approval','running','completed','failed','skipped','cancelled')),
  arguments jsonb not null default '{}'::jsonb,
  result text,
  error text,
  evidence jsonb not null default '{}'::jsonb,
  started_at timestamptz,
  completed_at timestamptz,
  duration_ms integer,
  created_at timestamptz not null default now()
);

-- One row per plan step; progress reports update the same row so live telemetry is
-- idempotent even when the agent reconnects and replays a step.
create unique index if not exists megan_execution_steps_job_step_key
  on public.megan_execution_steps(job_id, step_index);
create index if not exists megan_execution_steps_user_idx
  on public.megan_execution_steps(user_id, created_at desc);

alter table public.megan_execution_steps enable row level security;
grant select, insert, update, delete on public.megan_execution_steps to authenticated;
grant all on public.megan_execution_steps to service_role;

drop policy if exists "Users read own execution steps" on public.megan_execution_steps;
create policy "Users read own execution steps" on public.megan_execution_steps
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- === Jobs =====================================================================
alter table public.megan_execution_jobs
  add column if not exists plan jsonb not null default '[]'::jsonb,
  add column if not exists current_step integer not null default 0,
  add column if not exists progress jsonb not null default '{}'::jsonb,
  add column if not exists approved_steps jsonb not null default '[]'::jsonb,
  add column if not exists lease_owner text,
  add column if not exists lease_expires_at timestamptz,
  add column if not exists cancelled_at timestamptz,
  add column if not exists task_conversation_id uuid,
  add column if not exists model_profile text,
  add column if not exists routed_by text;

alter table public.megan_execution_jobs drop constraint if exists megan_execution_jobs_status_check;
alter table public.megan_execution_jobs
  add constraint megan_execution_jobs_status_check
  check (status in ('awaiting_approval','scheduled','queued','running','paused','completed','failed','cancelled'));

alter table public.megan_execution_jobs drop constraint if exists megan_execution_jobs_mode_check;
alter table public.megan_execution_jobs
  add constraint megan_execution_jobs_mode_check
  check (mode in ('supervised','autonomous','x'));

create index if not exists megan_execution_jobs_user_status_idx
  on public.megan_execution_jobs(user_id, status, created_at desc);

-- === Approvals ================================================================
-- Step-level approvals so a task can pause mid-plan without losing its place.
create table if not exists public.megan_execution_approvals (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.megan_execution_jobs(id) on delete cascade,
  step_id uuid references public.megan_execution_steps(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  action text not null,
  risk text not null default 'sensitive',
  summary text not null check (char_length(summary) between 1 and 1000),
  arguments_preview jsonb not null default '{}'::jsonb,
  status text not null default 'pending'
    check (status in ('pending','approved','rejected','expired')),
  requested_at timestamptz not null default now(),
  decided_at timestamptz,
  expires_at timestamptz not null default (now() + interval '30 minutes')
);

create index if not exists megan_execution_approvals_job_idx
  on public.megan_execution_approvals(job_id, requested_at desc);
create index if not exists megan_execution_approvals_user_pending_idx
  on public.megan_execution_approvals(user_id, status)
  where status = 'pending';

alter table public.megan_execution_approvals enable row level security;
grant select, insert, update, delete on public.megan_execution_approvals to authenticated;
grant all on public.megan_execution_approvals to service_role;

drop policy if exists "Users manage own execution approvals" on public.megan_execution_approvals;
create policy "Users manage own execution approvals" on public.megan_execution_approvals
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- === Atomic claim with permission scopes ======================================
create or replace function public.megan_claim_device_executions(p_device_id uuid, p_limit integer default 3)
returns setof public.megan_execution_jobs
language plpgsql security invoker set search_path = public
as $$
begin
  return query
  with picked as (
    select j.id
    from public.megan_execution_jobs j
    join public.megan_execution_devices d on d.id = p_device_id and d.user_id = j.user_id and d.status = 'active'
    where j.target = 'device' and j.status = 'queued'
      and (j.device_id is null or j.device_id = p_device_id)
    order by j.created_at asc
    limit greatest(1, least(coalesce(p_limit, 3), 5))
    for update of j skip locked
  )
  update public.megan_execution_jobs j
    set status = 'running', device_id = p_device_id, started_at = now(),
        attempts = attempts + 1, updated_at = now(),
        lease_owner = p_device_id::text,
        lease_expires_at = now() + interval '10 minutes'
  from picked
  where j.id = picked.id
  returning j.*;
end;
$$;

-- === Step progress reporting ==================================================
create or replace function public.megan_report_execution_step(
  p_device_id uuid,
  p_job_id uuid,
  p_step_index integer,
  p_status text,
  p_action text,
  p_result text default null,
  p_error text default null,
  p_evidence jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql security invoker set search_path = public
as $fn$
declare
  job public.megan_execution_jobs;
  step_id uuid;
  allowed text[] := array['pending','awaiting_approval','running','completed','failed','skipped','cancelled'];
begin
  if p_status is null or not (p_status = any(allowed)) then
    raise exception 'Unsupported execution step status';
  end if;

  select * into job from public.megan_execution_jobs
    where id = p_job_id and device_id = p_device_id and status in ('running','paused')
    for update;
  if job.id is null then
    raise exception 'Running task not found for this device';
  end if;

  insert into public.megan_execution_steps
    (job_id, user_id, step_index, action, risk, status, arguments, result, error, evidence, started_at, completed_at, duration_ms)
  values (
    p_job_id, job.user_id, greatest(0, p_step_index), coalesce(p_action, 'unknown'), 'routine', p_status,
    coalesce(job.plan -> greatest(0, p_step_index) -> 'arguments', '{}'::jsonb),
    left(coalesce(p_result, ''), 20000),
    left(coalesce(p_error, ''), 2000),
    coalesce(p_evidence, '{}'::jsonb),
    case when p_status = 'running' then now() else null end,
    case when p_status in ('completed','failed','skipped','cancelled') then now() else null end,
    null
  )
  on conflict (job_id, step_index) do update
    set status = excluded.status,
        action = excluded.action,
        result = coalesce(excluded.result, public.megan_execution_steps.result),
        error = coalesce(excluded.error, public.megan_execution_steps.error),
        evidence = coalesce(excluded.evidence, public.megan_execution_steps.evidence),
        started_at = coalesce(public.megan_execution_steps.started_at, excluded.started_at),
        completed_at = coalesce(excluded.completed_at, public.megan_execution_steps.completed_at),
        duration_ms = case when excluded.completed_at is not null and public.megan_execution_steps.started_at is not null
          then extract(milliseconds from (excluded.completed_at - public.megan_execution_steps.started_at))::integer
          else public.megan_execution_steps.duration_ms end
  returning id into step_id;

  update public.megan_execution_jobs
    set current_step = greatest(0, p_step_index),
        progress = jsonb_build_object(
          'step_index', greatest(0, p_step_index),
          'action', coalesce(p_action, 'unknown'),
          'status', p_status,
          'updated_at', now()
        ),
        updated_at = now(),
        lease_expires_at = now() + interval '10 minutes'
    where id = p_job_id;

  return jsonb_build_object('ok', true, 'step_id', step_id);
end;
$fn$;

revoke all on function public.megan_report_execution_step(uuid, uuid, integer, text, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.megan_report_execution_step(uuid, uuid, integer, text, text, text, text, jsonb) to service_role;

-- === Approval gate ============================================================
-- Returns the pending approval ID when a step needs a human decision, or null when
-- the plan may continue. Written as a function so the check is atomic and can run
-- from the Worker's service role only.
create or replace function public.megan_request_step_approval(
  p_job_id uuid,
  p_step_index integer,
  p_action text,
  p_risk text,
  p_summary text,
  p_arguments_preview jsonb default '{}'::jsonb
)
returns uuid
language plpgsql security invoker set search_path = public
as $fn$
declare
  job public.megan_execution_jobs;
  approval_id uuid;
begin
  select * into job from public.megan_execution_jobs where id = p_job_id for update;
  if job.id is null then raise exception 'Task not found'; end if;
  if job.status in ('completed','failed','cancelled') then
    raise exception 'Task is already finished';
  end if;

  insert into public.megan_execution_approvals (job_id, user_id, action, risk, summary, arguments_preview)
  values (p_job_id, job.user_id, coalesce(p_action,'unknown'), coalesce(p_risk,'sensitive'),
          left(coalesce(p_summary,'Approve this action.'), 1000), coalesce(p_arguments_preview,'{}'::jsonb))
  returning id into approval_id;

  update public.megan_execution_jobs
    set status = 'awaiting_approval',
        current_step = greatest(0, p_step_index),
        progress = jsonb_build_object('step_index', greatest(0, p_step_index), 'action', p_action, 'status', 'awaiting_approval', 'approval_id', approval_id),
        updated_at = now()
    where id = p_job_id;

  return approval_id;
end;
$fn$;

revoke all on function public.megan_request_step_approval(uuid, integer, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.megan_request_step_approval(uuid, integer, text, text, text, jsonb) to service_role;

-- === Heartbeat with capability reporting ======================================
create or replace function public.megan_device_heartbeat(
  p_device_id uuid,
  p_agent_version text default null,
  p_permission_scopes jsonb default null,
  p_capabilities jsonb default null
)
returns jsonb
language plpgsql security invoker set search_path = public
as $fn$
declare
  touched integer;
begin
  update public.megan_execution_devices
    set last_seen_at = now(),
        last_heartbeat_at = now(),
        status = 'active',
        agent_version = coalesce(p_agent_version, agent_version),
        permission_scopes = coalesce(p_permission_scopes, permission_scopes),
        capabilities = coalesce(p_capabilities, capabilities)
    where id = p_device_id and status = 'active';
  get diagnostics touched = row_count;
  return jsonb_build_object('ok', touched > 0);
end;
$fn$;

revoke all on function public.megan_device_heartbeat(uuid, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.megan_device_heartbeat(uuid, text, jsonb, jsonb) to service_role;

-- === Lease recovery respects the longer per-action budgets ====================
create or replace function public.megan_recover_stale_executions(
  p_cloud_timeout_seconds integer default 600,
  p_device_timeout_seconds integer default 300
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  recovered_cloud integer := 0;
  failed_cloud integer := 0;
  recovered_device integer := 0;
  failed_device integer := 0;
begin
  update public.megan_execution_jobs
    set status = 'failed',
        error = 'Execution lease expired after the maximum number of attempts.',
        completed_at = now(),
        updated_at = now()
  where target = 'cloud' and status = 'running'
    and started_at <= now() - make_interval(secs => greatest(60, least(coalesce(p_cloud_timeout_seconds, 600), 3600)))
    and attempts >= max_attempts;
  get diagnostics failed_cloud = row_count;

  update public.megan_execution_jobs
    set status = 'queued',
        error = 'Recovered after an interrupted execution; retrying.',
        started_at = null,
        completed_at = null,
        updated_at = now()
  where target = 'cloud' and status = 'running'
    and started_at <= now() - make_interval(secs => greatest(60, least(coalesce(p_cloud_timeout_seconds, 600), 3600)))
    and attempts < max_attempts;
  get diagnostics recovered_cloud = row_count;

  -- Device leases use leased expiry so long-running actions (installs, plans) are
  -- not reclaimed while the agent is still heartbeating.
  update public.megan_execution_jobs
    set status = 'failed',
        device_id = null,
        error = 'Device execution lease expired after the maximum number of attempts.',
        completed_at = now(),
        updated_at = now()
  where target = 'device' and status = 'running'
    and coalesce(lease_expires_at, started_at + make_interval(secs => greatest(60, least(coalesce(p_device_timeout_seconds, 300), 1800)))) <= now()
    and attempts >= max_attempts;
  get diagnostics failed_device = row_count;

  update public.megan_execution_jobs
    set status = 'queued',
        device_id = null,
        error = 'Recovered after the device agent disconnected; retrying.',
        started_at = null,
        completed_at = null,
        updated_at = now()
  where target = 'device' and status = 'running'
    and coalesce(lease_expires_at, started_at + make_interval(secs => greatest(60, least(coalesce(p_device_timeout_seconds, 300), 1800)))) <= now()
    and attempts < max_attempts;
  get diagnostics recovered_device = row_count;

  return jsonb_build_object(
    'recovered_cloud', recovered_cloud,
    'failed_cloud', failed_cloud,
    'recovered_device', recovered_device,
    'failed_device', failed_device
  );
end;
$$;

revoke all on function public.megan_recover_stale_executions(integer, integer) from public, anon, authenticated;
grant execute on function public.megan_recover_stale_executions(integer, integer) to service_role;
