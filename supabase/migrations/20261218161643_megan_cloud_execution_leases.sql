-- Fence cloud execution result writes to the scheduler invocation that claimed the job.
-- The lease is longer than the Cloudflare Cron Trigger wall-clock budget, so a
-- healthy Worker is not reclaimed while it is still allowed to run.
create or replace function public.megan_claim_cloud_executions_with_lease(
  p_lease_owner text,
  p_limit integer default 5
)
returns setof public.megan_execution_jobs
language plpgsql
security invoker
set search_path = public
as $$
begin
  if p_lease_owner is null
     or p_lease_owner !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
    raise exception 'A valid cloud execution lease owner UUID is required.';
  end if;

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
    set status = 'running',
        started_at = now(),
        attempts = attempts + 1,
        updated_at = now(),
        lease_owner = p_lease_owner,
        lease_expires_at = now() + interval '20 minutes'
  from picked
  where j.id = picked.id
  returning j.*;
end;
$$;

revoke all on function public.megan_claim_cloud_executions_with_lease(text, integer)
  from public, anon, authenticated;
grant execute on function public.megan_claim_cloud_executions_with_lease(text, integer)
  to service_role;
