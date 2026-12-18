alter table public.megan_messages
  add column if not exists is_pinned boolean not null default false;

create index if not exists megan_messages_user_pinned_created_idx
  on public.megan_messages(user_id, is_pinned desc, created_at desc);
