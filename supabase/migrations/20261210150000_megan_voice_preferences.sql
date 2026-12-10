create table if not exists public.megan_voice_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  speech_rate numeric not null default 0.94 check (speech_rate between 0.5 and 2),
  speech_pitch numeric not null default 0.9 check (speech_pitch between 0 and 2),
  auto_speak boolean not null default true,
  updated_at timestamptz not null default now()
);

alter table public.megan_voice_preferences enable row level security;
drop policy if exists "users own voice preferences" on public.megan_voice_preferences;
create policy "users own voice preferences" on public.megan_voice_preferences
  for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
revoke all on table public.megan_voice_preferences from anon;
grant select, insert, update on table public.megan_voice_preferences to authenticated;
