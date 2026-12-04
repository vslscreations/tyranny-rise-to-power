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

-- auth.admin.signOut() needs the subject's own access token, which the server never holds.
-- Revoke by deleting the subject's Auth sessions (refresh tokens cascade), but only for a
-- started attempt of an owner-approved revoke_sessions proposal.
CREATE OR REPLACE FUNCTION public.tec_action_session_revoke_sessions_server(
  p_proposal uuid,p_version integer,p_attempt uuid,p_actor_auth_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE target_user uuid; removed integer;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_actor_auth_user_id IS NULL OR NOT EXISTS(
    SELECT 1 FROM public.citizens c JOIN public.moneytree_owners o ON o.citizen_id=c.id
    WHERE c.auth_user_id=p_actor_auth_user_id
  ) THEN RAISE EXCEPTION 'Trusted TEST Auth Admin service and owner identity required.' USING ERRCODE='42501'; END IF;
  SELECT c.auth_user_id INTO target_user FROM public.tec_action_execution_attempts a
    JOIN public.tec_action_proposals p ON p.proposal_id=a.proposal_id
    JOIN public.citizens c ON c.id=p.subject_citizen_id
   WHERE a.attempt_id=p_attempt AND a.proposal_id=p_proposal AND a.proposal_version=p_version AND a.status='started'
     AND p.action_type='revoke_sessions' AND p.version=p_version;
  IF target_user IS NULL THEN RAISE EXCEPTION 'No started session revocation attempt matches.' USING ERRCODE='PT409'; END IF;
  DELETE FROM auth.sessions WHERE user_id=target_user;
  GET DIAGNOSTICS removed=ROW_COUNT;
  RETURN jsonb_build_object('sessions_revoked',removed);
END; $$;
ALTER FUNCTION public.tec_action_session_revoke_sessions_server(uuid,integer,uuid,uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.tec_action_session_revoke_sessions_server(uuid,integer,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.tec_action_session_revoke_sessions_server(uuid,integer,uuid,uuid) TO service_role;

COMMIT;
