-- Link autonomous runs to the routine that spawned them, without changing existing runs.
begin;

alter table public.scheduled_routines
  add constraint scheduled_routines_id_user_id_key unique (id, user_id);

alter table public.agent_runs
  add column if not exists routine_id uuid;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'agent_runs_routine_user_fkey'
      and conrelid = 'public.agent_runs'::regclass
  ) then
    alter table public.agent_runs
      add constraint agent_runs_routine_user_fkey
      foreign key (routine_id, user_id)
      references public.scheduled_routines (id, user_id)
      on delete set null (routine_id);
  end if;
end;
$$;

create index if not exists agent_runs_routine_user_idx
  on public.agent_runs (routine_id, user_id)
  where routine_id is not null;

commit;
