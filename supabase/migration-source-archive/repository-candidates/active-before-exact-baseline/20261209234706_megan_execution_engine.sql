-- Persistent, tenant-scoped execution jobs and device enrollment for Megan.
create table if not exists public.megan_execution_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 160),
  instructions text not null check (char_length(instructions) between 1 and 12000),
  target text not null default 'cloud' check (target in ('cloud','device')),
  mode text not null default 'supervised' check (mode in ('supervised','autonomous','x')),
  action text,
  arguments jsonb not null default '{}'::jsonb,
  status text not null default 'awaiting_approval' check (status in ('awaiting_approval','scheduled','queued','running','completed','failed','cancelled')),
  approval_required boolean not null default true,
  schedule_at timestamptz,
  device_id uuid,
  result text,
  error text,
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 3 check (max_attempts between 1 and 10),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists megan_execution_jobs_user_created_idx on public.megan_execution_jobs(user_id, created_at desc);
create index if not exists megan_execution_jobs_dispatch_idx on public.megan_execution_jobs(target, status, schedule_at) where status in ('scheduled','queued');

create table if not exists public.megan_execution_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  platform text not null check (platform in ('windows')),
  token_hash text not null unique check (char_length(token_hash) = 64),
  status text not null default 'active' check (status in ('active','revoked')),
  last_seen_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.megan_execution_jobs add constraint megan_execution_jobs_device_fk
  foreign key (device_id) references public.megan_execution_devices(id) on delete set null;
create index if not exists megan_execution_devices_user_idx on public.megan_execution_devices(user_id, created_at desc);

alter table public.megan_execution_jobs enable row level security;
alter table public.megan_execution_devices enable row level security;
grant select, insert, update, delete on public.megan_execution_jobs to authenticated;
grant select, insert, update, delete on public.megan_execution_devices to authenticated;
grant all on public.megan_execution_jobs to service_role;
grant all on public.megan_execution_devices to service_role;
create policy "Users manage own execution jobs" on public.megan_execution_jobs
  for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "Users manage own execution devices" on public.megan_execution_devices
  for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Atomic claim: a device can only receive jobs belonging to its own account.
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
        attempts = attempts + 1, updated_at = now()
  from picked
  where j.id = picked.id
  returning j.*;
end;
$$;

create or replace function public.megan_promote_scheduled_executions()
returns jsonb language plpgsql security invoker set search_path = public
as $fn$
declare changed integer;
begin
  update public.megan_execution_jobs
    set status = case when approval_required then 'awaiting_approval' else 'queued' end, updated_at = now()
  where status = 'scheduled' and schedule_at <= now();
  get diagnostics changed = row_count;
  return jsonb_build_object('promoted', changed);
end;
$fn$;

create or replace function public.megan_claim_cloud_executions(p_limit integer default 5)
returns setof public.megan_execution_jobs
language plpgsql security invoker set search_path = public
as $fn$
begin
  return query
  with picked as (
    select j.id
    from public.megan_execution_jobs j
    where j.target = 'cloud' and j.status = 'queued'
    order by j.created_at asc
    limit greatest(1, least(coalesce(p_limit, 5), 10))
    for update skip locked
  )
  update public.megan_execution_jobs j
    set status = 'running', started_at = now(), attempts = attempts + 1, updated_at = now()
  from picked
  where j.id = picked.id
  returning j.*;
end;
$fn$;

revoke all on function public.megan_claim_device_executions(uuid, integer) from public, anon, authenticated;
revoke all on function public.megan_promote_scheduled_executions() from public, anon, authenticated;
revoke all on function public.megan_claim_cloud_executions(integer) from public, anon, authenticated;
grant execute on function public.megan_claim_device_executions(uuid, integer) to service_role;
grant execute on function public.megan_promote_scheduled_executions() to service_role;
grant execute on function public.megan_claim_cloud_executions(integer) to service_role;
