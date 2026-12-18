\set ON_ERROR_STOP on

BEGIN;

CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;

CREATE TABLE public.megan_execution_jobs (
  id uuid PRIMARY KEY,
  target text NOT NULL,
  status text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  lease_owner text,
  lease_expires_at timestamptz
);

ALTER TABLE public.megan_execution_jobs ENABLE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA public TO service_role, anon;
GRANT SELECT, UPDATE ON public.megan_execution_jobs TO service_role;

\i supabase/migrations/20261211132226_megan_cloud_execution_leases.sql

INSERT INTO public.megan_execution_jobs (id, target, status, created_at, attempts)
VALUES
  ('00000000-0000-4000-8000-000000000001', 'cloud', 'queued', now() - interval '2 minutes', 0),
  ('00000000-0000-4000-8000-000000000002', 'cloud', 'queued', now() - interval '1 minute', 0),
  ('00000000-0000-4000-8000-000000000003', 'device', 'queued', now(), 0),
  ('00000000-0000-4000-8000-000000000004', 'cloud', 'running', now(), 1);

SET ROLE service_role;
SELECT id
FROM public.megan_claim_cloud_executions_with_lease(
  '11111111-1111-4111-8111-111111111111',
  5
);
RESET ROLE;

DO $$
DECLARE
  claimed integer;
BEGIN
  SELECT count(*) INTO claimed
  FROM public.megan_execution_jobs
  WHERE target = 'cloud'
    AND status = 'running'
    AND lease_owner = '11111111-1111-4111-8111-111111111111';
  IF claimed <> 2 THEN
    RAISE EXCEPTION 'expected two cloud jobs to be claimed, got %', claimed;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.megan_execution_jobs
    WHERE id = '00000000-0000-4000-8000-000000000003'
      AND (status <> 'queued' OR lease_owner IS NOT NULL)
  ) THEN
    RAISE EXCEPTION 'device job was incorrectly claimed by the cloud RPC';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.megan_execution_jobs
    WHERE id IN (
      '00000000-0000-4000-8000-000000000001',
      '00000000-0000-4000-8000-000000000002'
    )
      AND (attempts <> 1 OR lease_expires_at <= now() + interval '19 minutes'
           OR lease_expires_at > now() + interval '21 minutes')
  ) THEN
    RAISE EXCEPTION 'claimed jobs do not have the expected attempt count and 20-minute lease';
  END IF;
END;
$$;

DO $$
BEGIN
  BEGIN
    PERFORM * FROM public.megan_claim_cloud_executions_with_lease('not-a-uuid', 5);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'A valid cloud execution lease owner UUID is required.' THEN
      RETURN;
    END IF;
    RAISE;
  END;
  RAISE EXCEPTION 'invalid lease owner was accepted';
END;
$$;

SET ROLE anon;
DO $$
BEGIN
  BEGIN
    PERFORM * FROM public.megan_claim_cloud_executions_with_lease(
      '22222222-2222-4222-8222-222222222222',
      5
    );
  EXCEPTION WHEN insufficient_privilege THEN
    RETURN;
  END;
  RAISE EXCEPTION 'anon unexpectedly executed the cloud lease RPC';
END;
$$;
RESET ROLE;

ROLLBACK;
