-- Cover the owner-scoped composite foreign keys introduced by the agentic workspace migration.
-- Safe to run repeatedly.
begin;

create index if not exists agent_runs_conversation_user_idx
  on public.agent_runs (conversation_id, user_id)
  where conversation_id is not null;
create index if not exists agent_runs_project_user_idx
  on public.agent_runs (project_id, user_id)
  where project_id is not null;
create index if not exists agent_steps_run_user_idx
  on public.agent_steps (run_id, user_id);
create index if not exists megan_conversations_project_user_idx
  on public.megan_conversations (project_id, user_id)
  where project_id is not null;
create index if not exists megan_memories_project_user_idx
  on public.megan_memories (project_id, user_id)
  where project_id is not null;
create index if not exists pending_tool_calls_conversation_user_idx
  on public.pending_tool_calls (conversation_id, user_id)
  where conversation_id is not null;
create index if not exists pending_tool_calls_run_user_idx
  on public.pending_tool_calls (run_id, user_id)
  where run_id is not null;
create index if not exists scheduled_routines_project_user_idx
  on public.scheduled_routines (project_id, user_id)
  where project_id is not null;
create index if not exists usage_logs_conversation_user_idx
  on public.usage_logs (conversation_id, user_id)
  where conversation_id is not null;
create index if not exists usage_logs_run_user_idx
  on public.usage_logs (run_id, user_id)
  where run_id is not null;

commit;
