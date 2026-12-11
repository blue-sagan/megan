create index if not exists megan_usage_events_conversation_created_idx
  on public.megan_usage_events(conversation_id, created_at desc);
