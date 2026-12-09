create table if not exists public.megan_voice_settings (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null unique references auth.users(id) on delete cascade,
 provider text not null default 'kokoro',
 base_url text not null check (char_length(base_url) <= 2048),
 model text not null check (char_length(model) between 1 and 120),
 voice text not null check (char_length(voice) between 1 and 120),
 encrypted_secret text not null,
 key_hint text not null default '',
 updated_at timestamptz not null default now()
);
alter table public.megan_voice_settings enable row level security;
create policy "Users manage their own voice settings" on public.megan_voice_settings
 for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
