alter table public.megan_model_credentials
  add column if not exists protocol text not null default 'openai';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.megan_model_credentials'::regclass
      and conname = 'megan_model_credentials_protocol_check'
  ) then
    alter table public.megan_model_credentials
      add constraint megan_model_credentials_protocol_check
      check (protocol in ('openai', 'anthropic'));
  end if;
end $$;
