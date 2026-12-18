create table if not exists public.megan_model_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  default_model_id text not null default 'auto',
  profile_models jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  constraint megan_model_preferences_default_model_length
    check (char_length(default_model_id) <= 300),
  constraint megan_model_preferences_profiles_object
    check (
      jsonb_typeof(profile_models) = 'object'
      and profile_models - array['fast','reasoning','coding','vision']::text[] = '{}'::jsonb
    )
);

alter table public.megan_model_preferences enable row level security;

drop policy if exists "users own model preferences" on public.megan_model_preferences;
create policy "users own model preferences" on public.megan_model_preferences
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

revoke all on table public.megan_model_preferences from anon;
grant select, insert, update, delete on table public.megan_model_preferences to authenticated;
