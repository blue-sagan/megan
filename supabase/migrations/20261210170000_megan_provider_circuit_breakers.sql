alter table public.megan_model_credentials
  add column if not exists failure_count integer not null default 0 check (failure_count between 0 and 10),
  add column if not exists cooldown_until timestamptz;

create index if not exists megan_model_credentials_cooldown_idx
  on public.megan_model_credentials(user_id, cooldown_until);
