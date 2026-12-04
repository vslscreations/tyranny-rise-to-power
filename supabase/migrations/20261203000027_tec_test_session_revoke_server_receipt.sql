BEGIN;

-- Only the TEST-scoped Auth Admin Edge Function may attest an external session
-- revocation. Owner browser JWTs can no longer forge a successful receipt.
CREATE FUNCTION public.tec_action_session_revoke_begin_server(
  p_proposal uuid,p_version integer,p_actor_auth_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_actor_auth_user_id IS NULL OR NOT EXISTS(
    SELECT 1 FROM public.citizens c JOIN public.moneytree_owners o ON o.citizen_id=c.id
    WHERE c.auth_user_id=p_actor_auth_user_id
  ) THEN RAISE EXCEPTION 'Trusted TEST Auth Admin service and owner identity required.' USING ERRCODE='42501'; END IF;
  PERFORM set_config('request.jwt.claim.sub',p_actor_auth_user_id::text,true);
  RETURN public.tec_action_session_revoke_begin(p_proposal,p_version);
END; $$;

CREATE FUNCTION public.tec_action_session_revoke_finish_server(
  p_proposal uuid,p_version integer,p_attempt uuid,p_success boolean,p_result jsonb,p_actor_auth_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_actor_auth_user_id IS NULL OR NOT EXISTS(
    SELECT 1 FROM public.citizens c JOIN public.moneytree_owners o ON o.citizen_id=c.id
    WHERE c.auth_user_id=p_actor_auth_user_id
  ) THEN RAISE EXCEPTION 'Trusted TEST Auth Admin service and owner identity required.' USING ERRCODE='42501'; END IF;
  PERFORM set_config('request.jwt.claim.sub',p_actor_auth_user_id::text,true);
  RETURN public.tec_action_session_revoke_finish(p_proposal,p_version,p_attempt,p_success,p_result);
END; $$;

ALTER FUNCTION public.tec_action_session_revoke_begin_server(uuid,integer,uuid) OWNER TO postgres;
ALTER FUNCTION public.tec_action_session_revoke_finish_server(uuid,integer,uuid,boolean,jsonb,uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.tec_action_session_revoke_begin(uuid,integer),
  public.tec_action_session_revoke_finish(uuid,integer,uuid,boolean,jsonb) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.tec_action_session_revoke_begin_server(uuid,integer,uuid),
  public.tec_action_session_revoke_finish_server(uuid,integer,uuid,boolean,jsonb,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.tec_action_session_revoke_begin_server(uuid,integer,uuid),
  public.tec_action_session_revoke_finish_server(uuid,integer,uuid,boolean,jsonb,uuid) TO service_role;

COMMIT;
