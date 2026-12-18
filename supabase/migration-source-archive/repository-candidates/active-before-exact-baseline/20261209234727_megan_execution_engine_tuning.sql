-- Execution engine query-plan and RLS policy tuning.
create index if not exists megan_execution_jobs_device_id_idx
  on public.megan_execution_jobs(device_id)
  where device_id is not null;

drop policy if exists "Users manage own execution jobs" on public.megan_execution_jobs;
create policy "Users manage own execution jobs" on public.megan_execution_jobs
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users manage own execution devices" on public.megan_execution_devices;
create policy "Users manage own execution devices" on public.megan_execution_devices
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
