BEGIN;

-- Make the existing Moderator App available to owner-delegated security users
-- without granting them MoneyTree moderation authority or data access.
CREATE OR REPLACE FUNCTION public.can_access_moderator_app()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS(
    SELECT 1 FROM public.moneytree_moderators m JOIN public.citizens c ON c.id=m.citizen_id
    WHERE c.auth_user_id=auth.uid()
  ) OR EXISTS(
    SELECT 1 FROM public.citizens c JOIN public.moneytree_owners o ON o.citizen_id=c.id
    WHERE c.auth_user_id=auth.uid()
  ) OR EXISTS(
    SELECT 1 FROM public.tec_security_delegations d
    WHERE d.auth_user_id=auth.uid() AND d.revoked_at IS NULL
      AND (d.expires_at IS NULL OR d.expires_at>clock_timestamp())
      AND d.scopes && ARRAY['read_flags','submit_actions']::text[]
  );
$$;
ALTER FUNCTION public.can_access_moderator_app() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.can_access_moderator_app() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.can_access_moderator_app() TO authenticated;

-- The signed-in caller can retrieve only their own boolean capabilities. This
-- is used for navigation visibility; every data and action RPC still checks
-- its own owner/delegate scope.
CREATE FUNCTION public.tec_security_self_capabilities() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE uid uuid:=auth.uid(); is_owner boolean; is_moderator boolean; scopes jsonb;
BEGIN
  IF uid IS NULL THEN RETURN jsonb_build_object('allowed',false,'is_owner',false,'is_moderator',false,'scopes','{}'::jsonb); END IF;
  SELECT EXISTS(SELECT 1 FROM public.citizens c JOIN public.moneytree_owners o ON o.citizen_id=c.id WHERE c.auth_user_id=uid)
    INTO is_owner;
  SELECT EXISTS(SELECT 1 FROM public.citizens c JOIN public.moneytree_moderators m ON m.citizen_id=c.id WHERE c.auth_user_id=uid)
    INTO is_moderator;
  SELECT jsonb_build_object(
    'read_flags',is_owner OR EXISTS(SELECT 1 FROM public.tec_security_delegations d WHERE d.auth_user_id=uid AND d.revoked_at IS NULL
      AND (d.expires_at IS NULL OR d.expires_at>clock_timestamp()) AND 'read_flags'=ANY(d.scopes)),
    'read_evidence',is_owner OR EXISTS(SELECT 1 FROM public.tec_security_delegations d WHERE d.auth_user_id=uid AND d.revoked_at IS NULL
      AND (d.expires_at IS NULL OR d.expires_at>clock_timestamp()) AND 'read_evidence'=ANY(d.scopes)),
    'scan',is_owner OR EXISTS(SELECT 1 FROM public.tec_security_delegations d WHERE d.auth_user_id=uid AND d.revoked_at IS NULL
      AND (d.expires_at IS NULL OR d.expires_at>clock_timestamp()) AND 'scan'=ANY(d.scopes)),
    'draft_cases',is_owner OR EXISTS(SELECT 1 FROM public.tec_security_delegations d WHERE d.auth_user_id=uid AND d.revoked_at IS NULL
      AND (d.expires_at IS NULL OR d.expires_at>clock_timestamp()) AND 'draft_cases'=ANY(d.scopes)),
    'append_findings',is_owner OR EXISTS(SELECT 1 FROM public.tec_security_delegations d WHERE d.auth_user_id=uid AND d.revoked_at IS NULL
      AND (d.expires_at IS NULL OR d.expires_at>clock_timestamp()) AND 'append_findings'=ANY(d.scopes)),
    'submit_actions',is_owner OR EXISTS(SELECT 1 FROM public.tec_security_delegations d WHERE d.auth_user_id=uid AND d.revoked_at IS NULL
      AND (d.expires_at IS NULL OR d.expires_at>clock_timestamp()) AND 'submit_actions'=ANY(d.scopes))
  ) INTO scopes;
  RETURN jsonb_build_object('allowed',is_owner OR coalesce((scopes->>'read_flags')::boolean,false)
      OR coalesce((scopes->>'submit_actions')::boolean,false),
    'is_owner',is_owner,'is_moderator',is_moderator,'scopes',scopes);
END; $$;
ALTER FUNCTION public.tec_security_self_capabilities() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.tec_security_self_capabilities() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.tec_security_self_capabilities() TO authenticated;

-- Include the Phase 4 audit stream in the existing owner-only profile history.
CREATE OR REPLACE FUNCTION public.tec_administrative_history(p_citizen uuid,p_limit integer DEFAULT 50,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid; result jsonb; total integer;
BEGIN
  actor:=public.tec_authorized_owner();
  IF p_limit NOT BETWEEN 1 AND 100 OR p_offset NOT BETWEEN 0 AND 10000 THEN
    RAISE EXCEPTION 'Invalid administrative history page.' USING ERRCODE='22023'; END IF;
  WITH records AS (
    SELECT o.created_at occurred_at,'owner_adjustment' type,o.owner_citizen_id actor_id,c.public_name actor_name,
      'Owner balance adjustment' summary,jsonb_build_object('amount',o.amount,'reason',o.reason,'balance_before',o.balance_before,'balance_after',o.balance_after,
        'adjustment_id',o.id,'bulk_reference',bi.reference) details
    FROM public.owner_balance_adjustments o LEFT JOIN public.citizens c ON c.id=o.owner_citizen_id
      LEFT JOIN public.owner_bulk_balance_adjustment_items bi ON bi.adjustment_id=o.id WHERE o.target_citizen_id=p_citizen
    UNION ALL
    SELECT w.occurred_at,'activity:'||w.entity_type,w.actor_id,w.actor_name,w.summary,w.details
    FROM public.world_activity w WHERE (w.subject_id=p_citizen OR w.entity_id=p_citizen::text)
      AND (w.category='administration' OR (w.entity_type='moneytree_contributions' AND w.action IN ('approved','rejected'))
        OR (w.entity_type='citizen_private' AND w.details->'changed_fields' ? 'account_status'))
      AND w.entity_type<>'owner_balance_adjustments'
    UNION ALL
    SELECT a.recorded_at,'reputation_access',NULL::uuid,'Owner',CASE WHEN a.operation='inspect' THEN 'Reputation history inspected' ELSE 'Reputation rules changed' END,
      jsonb_build_object('operation',a.operation,'reason',a.reason,'subject',a.subject,'previous_points',a.previous_points,'new_points',a.new_points)
    FROM citizen_reputation.admin_audit a WHERE a.subject=p_citizen::text
    UNION ALL
    SELECT a.occurred_at,'investigation_access',a.requester_citizen_id,c.public_name,'Sensitive investigation data accessed',
      jsonb_build_object('operation',a.operation,'filters',a.filter_summary,'db_role',a.db_role)
    FROM public.tec_investigation_access_audit a LEFT JOIN public.citizens c ON c.id=a.requester_citizen_id WHERE a.target_citizen_id=p_citizen
    UNION ALL
    SELECT a.occurred_at,'enforcement:'||a.operation,actor_c.id,actor_c.public_name,
      'Security action: '||replace(a.operation,'_',' '),
      jsonb_build_object('actor_auth_user_id',a.actor_auth_user_id,'actor_kind',a.actor_kind,'operation',a.operation,
        'proposal_id',a.proposal_id,'reason',a.reason,'previous_state',a.previous_state,'resulting_state',a.resulting_state,
        'evidence_refs',a.evidence_refs)
    FROM public.tec_enforcement_audit a LEFT JOIN public.citizens actor_c ON actor_c.auth_user_id=a.actor_auth_user_id
    WHERE a.subject_citizen_id=p_citizen
  ), page AS (SELECT * FROM records ORDER BY occurred_at DESC,type LIMIT p_limit OFFSET p_offset)
  SELECT (SELECT count(*)::integer FROM records),
    coalesce(jsonb_agg(to_jsonb(page) ORDER BY page.occurred_at DESC,page.type),'[]'::jsonb)
    INTO total,result FROM page;
  PERFORM public.tec_audit_access(actor,'administrative_history',p_citizen,jsonb_build_object('limit',p_limit,'offset',p_offset));
  RETURN jsonb_build_object('items',coalesce(result,'[]'::jsonb),'total',coalesce(total,0),'limit',p_limit,'offset',p_offset);
END; $$;
ALTER FUNCTION public.tec_administrative_history(uuid,integer,integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.tec_administrative_history(uuid,integer,integer) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.tec_administrative_history(uuid,integer,integer) TO authenticated;

COMMIT;
