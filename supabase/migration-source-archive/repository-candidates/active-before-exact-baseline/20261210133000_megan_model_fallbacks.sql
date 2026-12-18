alter table public.megan_model_preferences
  add column if not exists fallback_models jsonb not null default '[]'::jsonb;
