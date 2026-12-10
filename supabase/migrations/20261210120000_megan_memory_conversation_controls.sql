alter table public.megan_memories
  add column if not exists is_active boolean not null default true;

alter table public.megan_conversations
  add column if not exists is_pinned boolean not null default false,
  add column if not exists folder_name text;

create index if not exists megan_conversations_user_pinned_updated_idx
  on public.megan_conversations(user_id, is_pinned desc, updated_at desc);

create index if not exists megan_memories_user_active_importance_idx
  on public.megan_memories(user_id, is_active, importance desc, created_at desc);
