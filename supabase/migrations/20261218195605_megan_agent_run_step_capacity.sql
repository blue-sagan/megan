-- Widen the persisted step index for bounded configurable agent missions.
-- The Worker retains a default of eight steps and clamps the configured hard ceiling at 128.
begin;

alter table public.agent_steps
  drop constraint if exists agent_steps_step_index_check;

alter table public.agent_steps
  add constraint agent_steps_step_index_check
  check (step_index between 0 and 127);

commit;
