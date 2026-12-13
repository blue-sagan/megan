-- Megan execution preferences, task state and audit history.
--
-- Additive and safe to re-apply over the existing execution engine. Nothing here
-- changes an existing column, policy or row: it adds the persisted execution mode,
-- the resumable task-state document and an append-only audit trail.
--
-- Design notes:
--   * `megan_execution_preferences` holds one row per account (Work / Autonomous /
--     Full-control). Full-control must be explicitly enabled and is recorded separately
--     so a stale project setting can never widen PC automation on its own.
--   * `megan_execution_state` is the durable task document used to resume interrupted
--     work without repeating completed steps. It is per user and per task.
--   * `megan_execution_audit` is append-only: every dispatch, approval decision, retry,
--     cancellation and verified outcome. Secrets are never written to it; the Worker
--     redacts values before insert and the check constraints keep rows bounded.

begin;

-- === Execution preferences ===================================================
create table if not exists public.megan_execution_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  mode text not null default 'autonomous'
    check (mode in ('work', 'autonomous', 'full')),
  full_control_enabled boolean not null default false,
  voice_enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.megan_execution_preferences enable row level security;
grant select, insert, update, delete on public.megan_execution_preferences to authenticated;
grant all on public.megan_execution_preferences to service_role;

drop policy if exists "Users manage own execution preferences" on public.megan_execution_preferences;
create policy "Users manage own execution preferences"
  on public.megan_execution_preferences
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- Full-control can only be enabled deliberately. Clearing it always downgrades the mode
-- so an account cannot end up in `full` without the explicit flag.
create or replace function public.megan_normalize_execution_preferences()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.mode = 'full' and not coalesce(new.full_control_enabled, false) then
    new.mode := 'autonomous';
  end if;
  if new.mode <> 'full' and coalesce(new.full_control_enabled, false) then
    new.full_control_enabled := false;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists megan_normalize_execution_preferences on public.megan_execution_preferences;
create trigger megan_normalize_execution_preferences
before insert or update on public.megan_execution_preferences
for each row execute function public.megan_normalize_execution_preferences();

-- === Durable task state ======================================================
-- One document per task. `steps` is the ordered plan with per-step status so a task can
-- resume from the first unfinished step. The Worker validates every write; this table
-- stores only bounded JSON.
create table if not exists public.megan_execution_state (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  execution_id uuid references public.megan_execution_jobs(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  instruction text not null default '' check (char_length(instruction) <= 8000),
  surface text not null default 'device'
    check (surface in ('device', 'browser', 'cloud', 'research', 'mixed')),
  mode text not null default 'autonomous'
    check (mode in ('work', 'autonomous', 'full')),
  status text not null default 'created'
    check (status in ('created', 'planning', 'awaiting_approval', 'running', 'verifying', 'completed', 'failed', 'cancelled', 'paused')),
  steps jsonb not null default '[]'::jsonb check (jsonb_typeof(steps) = 'array'),
  current_step integer not null default 0 check (current_step >= 0),
  verification jsonb not null default '{}'::jsonb check (jsonb_typeof(verification) = 'object'),
  last_error text check (last_error is null or char_length(last_error) <= 2000),
  resumed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint megan_execution_state_id_user_key unique (id, user_id)
);

create unique index if not exists megan_execution_state_execution_uidx
  on public.megan_execution_state(user_id, execution_id)
  where execution_id is not null;
create index if not exists megan_execution_state_user_status_idx
  on public.megan_execution_state(user_id, status, updated_at desc);

alter table public.megan_execution_state enable row level security;
grant select, insert, update, delete on public.megan_execution_state to authenticated;
grant all on public.megan_execution_state to service_role;

drop policy if exists "Users manage own execution state" on public.megan_execution_state;
create policy "Users manage own execution state"
  on public.megan_execution_state
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- === Audit trail =============================================================
-- Append-only execution history. `detail` deliberately excludes arguments that could
-- carry a secret; the Worker writes a redacted summary and a hash-free step label.
create table if not exists public.megan_execution_audit (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  execution_id uuid references public.megan_execution_jobs(id) on delete cascade,
  event text not null check (char_length(event) between 1 and 60),
  actor text not null default 'megan'
    check (actor in ('megan', 'user', 'device', 'system')),
  mode text check (mode in ('work', 'autonomous', 'full')),
  tool text check (tool is null or char_length(tool) <= 80),
  risk text check (risk in ('routine', 'sensitive')),
  outcome text check (outcome in ('requested', 'approved', 'rejected', 'dispatched', 'succeeded', 'failed', 'cancelled', 'verified', 'unverified', 'blocked')),
  detail text check (detail is null or char_length(detail) <= 4000),
  created_at timestamptz not null default now()
);

create index if not exists megan_execution_audit_user_idx
  on public.megan_execution_audit(user_id, created_at desc);
create index if not exists megan_execution_audit_execution_idx
  on public.megan_execution_audit(execution_id, created_at asc);

alter table public.megan_execution_audit enable row level security;
grant select on public.megan_execution_audit to authenticated;
grant all on public.megan_execution_audit to service_role;

drop policy if exists "Users read own execution audit" on public.megan_execution_audit;
create policy "Users read own execution audit"
  on public.megan_execution_audit
  for select to authenticated
  using ((select auth.uid()) = user_id);

-- Audit rows are append-only for authenticated users; only the service role may clean up
-- (for example on account deletion, which cascades).
create or replace function public.megan_execution_audit_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Execution audit records are append-only.';
end;
$$;

drop trigger if exists megan_execution_audit_no_update on public.megan_execution_audit;
create trigger megan_execution_audit_no_update
before update or delete on public.megan_execution_audit
for each row execute function public.megan_execution_audit_append_only();

-- === Lease recovery extension ================================================
-- The existing recovery function already requeues interrupted device work. Add a
-- matching pass for the durable task document so an interrupted task is marked for
-- resumption instead of looking finished.
create or replace function public.megan_mark_interrupted_task_state()
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  marked integer := 0;
begin
  update public.megan_execution_state s
    set status = 'paused',
        last_error = coalesce(s.last_error, 'The device agent disconnected while this task was running.'),
        updated_at = now()
  where s.status = 'running'
    and exists (
      select 1 from public.megan_execution_jobs j
      where j.id = s.execution_id
        and j.status = 'queued'
        and j.target = 'device'
    );
  get diagnostics marked = row_count;
  return jsonb_build_object('marked_interrupted', marked);
end;
$$;
revoke all on function public.megan_mark_interrupted_task_state() from public, anon, authenticated;
grant execute on function public.megan_mark_interrupted_task_state() to service_role;

commit;
