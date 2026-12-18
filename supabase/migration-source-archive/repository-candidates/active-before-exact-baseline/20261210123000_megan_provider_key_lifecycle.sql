alter table public.megan_model_credentials
  add column if not exists last_used_at timestamptz;
