alter policy "users own composio policies" on public.megan_composio_policies
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
alter policy "users own usage events" on public.megan_usage_events
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
alter policy "users own usage preferences" on public.megan_usage_preferences
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
alter policy "users own voice preferences" on public.megan_voice_preferences
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
alter policy "Users manage their own MCP servers" on public.megan_mcp_servers
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
alter policy "Users manage their own voice settings" on public.megan_voice_settings
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
alter policy "Users manage their own Composio credentials" on public.megan_composio_credentials
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create index if not exists megan_chat_files_conversation_id_idx
  on public.megan_chat_files(conversation_id);
create index if not exists megan_chat_files_message_id_idx
  on public.megan_chat_files(message_id);
