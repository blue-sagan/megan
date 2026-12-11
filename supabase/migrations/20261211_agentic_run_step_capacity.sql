-- Keep the database step index wide enough for bounded, configurable missions.
-- The Worker caps the configured plan size at 128 to keep persisted checkpoints bounded.
begin;

alter table public.agent_steps
  drop constraint if exists agent_steps_step_index_check;

alter table public.agent_steps
  add constraint agent_steps_step_index_check
  check (step_index between 0 and 127);

commit;
