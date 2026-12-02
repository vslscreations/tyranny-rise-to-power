-- Forward-only ACL correction for public.owner_balance_self_check().
--
-- Production created this function in 20261130000018 without revoking the
-- default-privilege EXECUTE grant to service_role. 20261203000001 (recorded as
-- applied in Production via history repair, not executed) declares the approved
-- ACL as authenticated-only. This migration brings every environment to that ACL.
--
-- The function resolves the caller with auth.uid(); under service_role it
-- always returns (false, NULL), so no server-side caller can depend on it.
-- The only callers are browser RPCs made as the authenticated role.
--
-- Idempotent: a no-op where the ACL is already correct (TEST, fresh databases).
-- Does not change the function body, owner, or search_path.

BEGIN;

DO $preflight$
BEGIN
  IF to_regprocedure('public.owner_balance_self_check()') IS NULL THEN
    RAISE EXCEPTION 'public.owner_balance_self_check() is missing; apply 20261203000001 first';
  END IF;
END;
$preflight$;

REVOKE ALL ON FUNCTION public.owner_balance_self_check() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.owner_balance_self_check() TO authenticated;

DO $verify$
BEGIN
  IF NOT has_function_privilege('authenticated', 'public.owner_balance_self_check()', 'EXECUTE') THEN
    RAISE EXCEPTION 'authenticated lost EXECUTE on owner_balance_self_check()';
  END IF;
  IF has_function_privilege('anon', 'public.owner_balance_self_check()', 'EXECUTE')
     OR has_function_privilege('service_role', 'public.owner_balance_self_check()', 'EXECUTE') THEN
    RAISE EXCEPTION 'owner_balance_self_check() is still executable by anon or service_role';
  END IF;
END;
$verify$;

COMMIT;
