-- Restore the approved owner self-check used to gate the Moderator app's
-- owner-only tools. TEST is missing this function even though its owner
-- registry and authoritative owner predicate are present.
-- Source: 20261130000018_owner_balance_management.sql.
BEGIN;

DO $preflight$
BEGIN
  IF to_regclass('public.citizens') IS NULL
     OR to_regclass('public.moneytree_owners') IS NULL
     OR to_regprocedure('auth.uid()') IS NULL
     OR to_regprocedure('public.is_owner_for_authenticated_user(uuid)') IS NULL THEN
    RAISE EXCEPTION 'Requires the existing citizen, owner registry, auth.uid(), and approved owner predicate';
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='citizens' AND column_name='id' AND data_type='uuid'
     ) OR NOT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='citizens' AND column_name='auth_user_id' AND data_type='uuid'
     ) OR NOT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='moneytree_owners' AND column_name='citizen_id' AND data_type='uuid'
     ) THEN
    RAISE EXCEPTION 'Existing owner self-check table shape does not match the approved definition';
  END IF;
  IF to_regprocedure('public.owner_balance_self_check()') IS NOT NULL THEN
    RAISE EXCEPTION 'owner_balance_self_check already exists; inspect it before applying this migration';
  END IF;
END;
$preflight$;

CREATE FUNCTION public.owner_balance_self_check()
RETURNS TABLE (is_owner boolean, citizen_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user uuid;
  v_citizen_id uuid;
BEGIN
  v_user := auth.uid();
  IF v_user IS NULL THEN
    is_owner := false;
    citizen_id := NULL;
    RETURN NEXT;
    RETURN;
  END IF;

  SELECT c.id INTO v_citizen_id
  FROM public.citizens AS c
  WHERE c.auth_user_id = v_user
  LIMIT 1;

  IF v_citizen_id IS NULL THEN
    is_owner := false;
    citizen_id := NULL;
    RETURN NEXT;
    RETURN;
  END IF;

  is_owner := EXISTS (
    SELECT 1 FROM public.moneytree_owners AS mo WHERE mo.citizen_id = v_citizen_id
  );
  citizen_id := v_citizen_id;
  RETURN NEXT;
END;
$$;

ALTER FUNCTION public.owner_balance_self_check() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.owner_balance_self_check() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.owner_balance_self_check() TO authenticated;

COMMIT;
