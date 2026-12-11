-- Private, user-scoped storage for screenshots captured by approved desktop tasks.
-- All object writes and reads are performed by the Cloudflare Worker service role.
-- The bucket is private and has a strict per-object size/type limit.

create table if not exists public.megan_execution_artifacts (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.megan_execution_jobs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id uuid references public.megan_execution_devices(id) on delete set null,
  artifact_type text not null check (artifact_type in ('screenshot')),
  mime_type text not null check (mime_type = 'image/jpeg'),
  byte_size integer not null check (byte_size between 1 and 2097152),
  width integer not null check (width between 1 and 8192),
  height integer not null check (height between 1 and 8192),
  object_path text not null unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint megan_execution_artifacts_job_type_key unique (job_id, artifact_type),
  constraint megan_execution_artifacts_owner_job_key unique (user_id, job_id, id)
);

create index if not exists megan_execution_artifacts_user_job_idx
  on public.megan_execution_artifacts(user_id, job_id, created_at desc);

alter table public.megan_execution_artifacts enable row level security;
revoke all on public.megan_execution_artifacts from anon, authenticated;
grant select on public.megan_execution_artifacts to authenticated;
grant all on public.megan_execution_artifacts to service_role;

drop policy if exists "Users read own desktop execution artifacts" on public.megan_execution_artifacts;
create policy "Users read own desktop execution artifacts"
  on public.megan_execution_artifacts
  for select to authenticated
  using ((select auth.uid()) = user_id);

-- No authenticated storage.objects policies are created for this bucket.
-- Only the Worker service role can upload or retrieve screenshot bytes.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'megan-execution-artifacts',
  'megan-execution-artifacts',
  false,
  2097152,
  array['image/jpeg']::text[]
)
on conflict (id) do update
set name = excluded.name,
    public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;
