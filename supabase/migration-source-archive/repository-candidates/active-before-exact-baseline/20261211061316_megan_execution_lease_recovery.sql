-- Recover leases left behind when a Worker isolate or Windows agent exits mid-task.
-- The scheduler runs every minute; claims remain atomic through SKIP LOCKED.
create or replace function public.megan_recover_stale_executions(
  p_cloud_timeout_seconds integer default 600,
  p_device_timeout_seconds integer default 180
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

  update public.megan_execution_jobs
    set status = 'failed',
        device_id = null,
        error = 'Device execution lease expired after the maximum number of attempts.',
        completed_at = now(),
        updated_at = now()
  where target = 'device' and status = 'running'
    and started_at <= now() - make_interval(secs => greatest(30, least(coalesce(p_device_timeout_seconds, 180), 1800)))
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
    and started_at <= now() - make_interval(secs => greatest(30, least(coalesce(p_device_timeout_seconds, 180), 1800)))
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
