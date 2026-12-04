BEGIN;

-- The predicate is callable by authenticated RLS policies. Never let a client
-- probe another auth user's private suspension state through a direct RPC.
CREATE OR REPLACE FUNCTION public.tec_enforcement_is_suspended(p_auth_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT CASE WHEN auth.uid() IS NULL OR p_auth_user_id IS DISTINCT FROM auth.uid() THEN false
    ELSE EXISTS(SELECT 1 FROM public.citizens c JOIN public.tec_enforcement_state s ON s.citizen_id=c.id
      WHERE c.auth_user_id=auth.uid() AND s.suspended_since IS NOT NULL
        AND (s.suspended_indefinitely OR s.suspended_until>clock_timestamp())) END;
$$;
ALTER FUNCTION public.tec_enforcement_is_suspended(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.tec_enforcement_is_suspended(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.tec_enforcement_is_suspended(uuid) TO authenticated;

COMMIT;
