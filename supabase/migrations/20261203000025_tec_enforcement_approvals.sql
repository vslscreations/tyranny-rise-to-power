-- TEC Phase 4: owner-approved enforcement, delegated proposals, and server-side access gates.
-- Financial restrictions block new outgoing settlements while preserving incoming credits.
-- Suspension blocks authenticated app API access; pending gameplay remains stored for restoration.
BEGIN;

DO $$
BEGIN
  IF to_regclass('public.tec_security_delegations') IS NULL OR to_regclass('public.tec_investigation_cases') IS NULL
     OR to_regclass('public.moneytree_owners') IS NULL OR to_regclass('public.citizen_private') IS NULL THEN
    RAISE EXCEPTION 'TEC enforcement requires Security Intelligence migration 20261203000024.';
  END IF;
END $$;

ALTER TABLE public.tec_security_delegations DROP CONSTRAINT IF EXISTS tec_security_delegations_scopes_check;
ALTER TABLE public.tec_security_delegations ADD CONSTRAINT tec_security_delegations_scopes_check
  CHECK(scopes <@ ARRAY['read_flags','read_evidence','scan','draft_cases','append_findings','submit_actions']::text[]);

CREATE OR REPLACE FUNCTION public.tec_security_delegate(p_auth_user_id uuid,p_scopes text[],p_expires_at timestamptz,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE owner_id uuid; old public.tec_security_delegations; op text; clean_scopes text[];
BEGIN
  owner_id:=public.tec_authorized_owner();
  clean_scopes:=ARRAY(SELECT DISTINCT x FROM unnest(coalesce(p_scopes,ARRAY[]::text[])) x ORDER BY x);
  IF p_auth_user_id IS NULL OR cardinality(clean_scopes)=0 OR
     NOT clean_scopes <@ ARRAY['read_flags','read_evidence','scan','draft_cases','append_findings','submit_actions']::text[] OR
     p_expires_at IS NOT NULL AND p_expires_at<=clock_timestamp() OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 5 AND 500 THEN
    RAISE EXCEPTION 'Invalid security delegation.' USING ERRCODE='22023';
  END IF;
  SELECT * INTO old FROM public.tec_security_delegations WHERE auth_user_id=p_auth_user_id FOR UPDATE;
  op:=CASE WHEN FOUND THEN 'update' ELSE 'grant' END;
  INSERT INTO public.tec_security_delegations(auth_user_id,scopes,granted_by,expires_at,revoked_at,revoke_reason,grant_reason)
    VALUES(p_auth_user_id,clean_scopes,owner_id,p_expires_at,NULL,NULL,btrim(p_reason))
  ON CONFLICT(auth_user_id) DO UPDATE SET scopes=excluded.scopes,granted_by=excluded.granted_by,granted_at=clock_timestamp(),
    expires_at=excluded.expires_at,revoked_at=NULL,revoke_reason=NULL,grant_reason=excluded.grant_reason;
  INSERT INTO public.tec_security_delegation_audit(auth_user_id,actor_auth_user_id,operation,scopes,reason)
    VALUES(p_auth_user_id,auth.uid(),op,clean_scopes,btrim(p_reason));
  PERFORM public.tec_security_audit('owner','security_delegation_'||op,NULL,p_auth_user_id::text,jsonb_build_object('scopes',clean_scopes));
  RETURN jsonb_build_object('auth_user_id',p_auth_user_id,'scopes',clean_scopes,'expires_at',p_expires_at,'status','active');
END; $$;

CREATE TABLE public.tec_enforcement_state (
  citizen_id uuid PRIMARY KEY REFERENCES public.citizens(id) ON DELETE RESTRICT,
  financial_restricted_since timestamptz,
  financial_restricted_until timestamptz,
  suspended_since timestamptz,
  suspended_until timestamptz,
  suspended_indefinitely boolean NOT NULL DEFAULT false,
  account_status_before text,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK(financial_restricted_until IS NULL OR financial_restricted_since IS NOT NULL),
  CHECK(suspended_until IS NULL OR suspended_since IS NOT NULL),
  CHECK(NOT suspended_indefinitely OR (suspended_since IS NOT NULL AND suspended_until IS NULL))
);

CREATE TABLE public.tec_action_proposals (
  proposal_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  investigation_id uuid REFERENCES public.tec_investigation_cases(case_id) ON DELETE RESTRICT,
  subject_citizen_id uuid NOT NULL REFERENCES public.citizens(id) ON DELETE RESTRICT,
  action_type text NOT NULL CHECK(action_type IN ('official_warning','financial_restriction','account_suspension',
    'remove_financial_restriction','restore_account','balance_adjustment','revoke_sessions')),
  action_parameters jsonb NOT NULL CHECK(jsonb_typeof(action_parameters)='object'),
  evidence_refs jsonb NOT NULL CHECK(jsonb_typeof(evidence_refs)='array' AND jsonb_array_length(evidence_refs)<=100),
  justification text NOT NULL CHECK(length(btrim(justification)) BETWEEN 10 AND 3000),
  expected_consequences text NOT NULL CHECK(length(btrim(expected_consequences)) BETWEEN 10 AND 2000),
  proposed_duration_seconds bigint,
  proposed_by uuid NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','awaiting_approval','returned_for_revision','approved',
    'rejected','executed','execution_failed','expired')),
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  approval_snapshot jsonb,
  approved_by uuid,
  approved_at timestamptz,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  modified_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  executed_at timestamptz,
  CHECK(proposed_duration_seconds IS NULL OR proposed_duration_seconds>0)
);
CREATE INDEX tec_action_proposals_queue ON public.tec_action_proposals(status,created_at DESC,proposal_id DESC);
CREATE INDEX tec_action_proposals_subject ON public.tec_action_proposals(subject_citizen_id,created_at DESC,proposal_id DESC);

CREATE TABLE public.tec_action_decisions (
  decision_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  proposal_id uuid NOT NULL REFERENCES public.tec_action_proposals(proposal_id) ON DELETE RESTRICT,
  proposal_version integer NOT NULL,
  decision text NOT NULL CHECK(decision IN ('approved','rejected','returned_for_revision')),
  owner_auth_user_id uuid NOT NULL,
  reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 5 AND 2000),
  reviewed_snapshot jsonb NOT NULL,
  decided_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX tec_action_decisions_history ON public.tec_action_decisions(proposal_id,decided_at,decision_id);

CREATE TABLE public.tec_action_execution_attempts (
  attempt_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proposal_id uuid NOT NULL REFERENCES public.tec_action_proposals(proposal_id) ON DELETE RESTRICT,
  proposal_version integer NOT NULL,
  action_snapshot jsonb NOT NULL,
  actor_auth_user_id uuid NOT NULL,
  action_type text NOT NULL,
  status text NOT NULL CHECK(status IN ('started','executed','execution_failed')),
  outcome jsonb NOT NULL DEFAULT '{}'::jsonb,
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  finished_at timestamptz
);
CREATE UNIQUE INDEX tec_action_execution_one_success ON public.tec_action_execution_attempts(proposal_id,proposal_version)
  WHERE status='executed';
CREATE INDEX tec_action_execution_history ON public.tec_action_execution_attempts(proposal_id,started_at,attempt_id);

CREATE TABLE public.tec_official_warnings (
  warning_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proposal_id uuid NOT NULL UNIQUE REFERENCES public.tec_action_proposals(proposal_id) ON DELETE RESTRICT,
  investigation_id uuid REFERENCES public.tec_investigation_cases(case_id) ON DELETE RESTRICT,
  citizen_id uuid NOT NULL REFERENCES public.citizens(id) ON DELETE RESTRICT,
  issued_by uuid NOT NULL,
  reason text NOT NULL,
  evidence_refs jsonb NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX tec_official_warnings_citizen ON public.tec_official_warnings(citizen_id,issued_at DESC);

CREATE TABLE public.tec_enforcement_audit (
  audit_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_auth_user_id uuid,
  actor_kind text NOT NULL CHECK(actor_kind IN ('owner','delegate','system')),
  operation text NOT NULL,
  proposal_id uuid REFERENCES public.tec_action_proposals(proposal_id) ON DELETE RESTRICT,
  subject_citizen_id uuid REFERENCES public.citizens(id) ON DELETE RESTRICT,
  reason text NOT NULL,
  previous_state jsonb NOT NULL DEFAULT '{}'::jsonb,
  resulting_state jsonb NOT NULL DEFAULT '{}'::jsonb,
  evidence_refs jsonb NOT NULL DEFAULT '[]'::jsonb,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX tec_enforcement_audit_subject ON public.tec_enforcement_audit(subject_citizen_id,occurred_at DESC,audit_id DESC);
CREATE INDEX tec_enforcement_audit_proposal ON public.tec_enforcement_audit(proposal_id,occurred_at,audit_id);

ALTER TABLE public.tec_enforcement_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tec_action_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tec_action_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tec_action_execution_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tec_official_warnings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tec_enforcement_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tec_enforcement_state,public.tec_action_proposals,public.tec_action_decisions,
  public.tec_action_execution_attempts,public.tec_official_warnings,public.tec_enforcement_audit FROM PUBLIC,anon,authenticated,service_role;

-- Keep the existing protected-field guard authoritative; only approved server execution may set status.
CREATE OR REPLACE FUNCTION public.prevent_protected_citizen_changes() RETURNS trigger
LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME='citizens' THEN
    IF NEW.citizen_id IS DISTINCT FROM OLD.citizen_id THEN RAISE EXCEPTION 'Citizen ID cannot be changed.'; END IF;
    IF NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id THEN RAISE EXCEPTION 'Auth user link cannot be changed.'; END IF;
    IF NEW.registration_date IS DISTINCT FROM OLD.registration_date THEN RAISE EXCEPTION 'Registration date cannot be changed.'; END IF;
  END IF;
  IF TG_TABLE_NAME='citizen_private' THEN
    IF NEW.balance IS DISTINCT FROM OLD.balance AND NOT (current_user='postgres' AND (
      current_setting('app.moneytree_reward_credit',true)='on' OR current_setting('app.store_purchase_authorized',true)='on' OR
      current_setting('app.owner_balance_adjustment',true)='on' OR current_setting('app.level_reward_credit',true)='on' OR
      current_setting('app.imap_reward_credit',true)='on')) THEN RAISE EXCEPTION 'Balance cannot be changed by browser clients.'; END IF;
    IF NEW.profession IS DISTINCT FROM OLD.profession THEN RAISE EXCEPTION 'Profession cannot be changed by browser clients.'; END IF;
    IF NEW.social_class IS DISTINCT FROM OLD.social_class THEN RAISE EXCEPTION 'Social class cannot be changed by browser clients.'; END IF;
    IF NEW.education IS DISTINCT FROM OLD.education AND NOT (current_user='postgres' AND current_setting('app.store_purchase_authorized',true)='on') THEN RAISE EXCEPTION 'Education cannot be changed by browser clients.'; END IF;
    IF NEW.account_status IS DISTINCT FROM OLD.account_status AND NOT (current_user='postgres' AND current_setting('app.tec_enforcement_authorized',true)='on') THEN
      RAISE EXCEPTION 'Account status cannot be changed outside approved enforcement.'; END IF;
    IF NEW.privileges IS DISTINCT FROM OLD.privileges THEN RAISE EXCEPTION 'Privileges cannot be changed by browser clients.'; END IF;
  END IF;
  RETURN NEW;
END; $$;

CREATE FUNCTION public.tec_enforcement_state_json(p_citizen uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT coalesce((SELECT jsonb_build_object('financial_restricted_since',financial_restricted_since,
    'financial_restricted_until',financial_restricted_until,'financial_restricted',financial_restricted_since IS NOT NULL
      AND (financial_restricted_until IS NULL OR financial_restricted_until>clock_timestamp()),
    'suspended_since',suspended_since,'suspended_until',suspended_until,'suspended_indefinitely',suspended_indefinitely,
    'suspended',suspended_since IS NOT NULL AND (suspended_indefinitely OR suspended_until>clock_timestamp()),
    'account_status_before',account_status_before,'updated_at',updated_at)
    FROM public.tec_enforcement_state WHERE citizen_id=p_citizen),'{}'::jsonb);
$$;

CREATE FUNCTION public.tec_enforcement_financial_restricted(p_citizen uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS(SELECT 1 FROM public.tec_enforcement_state s WHERE s.citizen_id=p_citizen
    AND s.financial_restricted_since IS NOT NULL AND (s.financial_restricted_until IS NULL OR s.financial_restricted_until>clock_timestamp()));
$$;

CREATE FUNCTION public.tec_enforcement_is_suspended(p_auth_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS(SELECT 1 FROM public.citizens c JOIN public.tec_enforcement_state s ON s.citizen_id=c.id
    WHERE c.auth_user_id=p_auth_user_id AND s.suspended_since IS NOT NULL
      AND (s.suspended_indefinitely OR s.suspended_until>clock_timestamp()));
$$;

CREATE FUNCTION public.tec_enforcement_assert_active() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE uid uuid:=auth.uid(); citizen uuid; state_row public.tec_enforcement_state; cp public.citizen_private;
BEGIN
  IF uid IS NULL THEN RETURN; END IF;
  SELECT c.id INTO citizen FROM public.citizens c WHERE c.auth_user_id=uid;
  IF citizen IS NULL THEN RETURN; END IF;
  -- Read without locking: PostgREST runs GET and read-only RPC requests in READ ONLY transactions,
  -- where FOR UPDATE (and any write) fails with 25006 and would lock the citizen out of every read.
  SELECT * INTO state_row FROM public.tec_enforcement_state WHERE citizen_id=citizen;
  IF NOT FOUND OR state_row.suspended_since IS NULL THEN RETURN; END IF;
  IF NOT state_row.suspended_indefinitely AND state_row.suspended_until<=clock_timestamp() THEN
    -- Expired temporary suspension: access is allowed. Restoring the saved status is a write, so it is
    -- done only in a writable transaction (the next write request completes it).
    IF current_setting('transaction_read_only')='on' THEN RETURN; END IF;
    SELECT * INTO state_row FROM public.tec_enforcement_state WHERE citizen_id=citizen FOR UPDATE;
    IF state_row.suspended_since IS NULL OR state_row.suspended_indefinitely OR state_row.suspended_until>clock_timestamp() THEN
      IF state_row.suspended_since IS NOT NULL AND (state_row.suspended_indefinitely OR state_row.suspended_until>clock_timestamp()) THEN
        RAISE EXCEPTION 'Account access is suspended. Contact support after the restriction period.' USING ERRCODE='42501';
      END IF;
      RETURN;
    END IF;
    SELECT * INTO cp FROM public.citizen_private WHERE citizen_id=citizen FOR UPDATE;
    PERFORM set_config('app.tec_enforcement_authorized','on',true);
    UPDATE public.citizen_private SET account_status=coalesce(state_row.account_status_before,'active') WHERE citizen_id=citizen AND account_status='suspended';
    PERFORM set_config('app.tec_enforcement_authorized','off',true);
    UPDATE public.tec_enforcement_state SET suspended_since=NULL,suspended_until=NULL,suspended_indefinitely=false,
      account_status_before=NULL,updated_at=clock_timestamp() WHERE citizen_id=citizen;
    INSERT INTO public.tec_enforcement_audit(actor_auth_user_id,actor_kind,operation,subject_citizen_id,reason,previous_state,resulting_state)
      VALUES(NULL,'system','suspension_expired',citizen,'Temporary suspension expired automatically.',
        jsonb_build_object('account_status',cp.account_status,'suspended_until',state_row.suspended_until),
        jsonb_build_object('account_status',coalesce(state_row.account_status_before,'active'),'suspended',false));
    RETURN;
  END IF;
  RAISE EXCEPTION 'Account access is suspended. Contact support after the restriction period.' USING ERRCODE='42501';
END; $$;

-- Direct, RPC, and authenticated Edge Function PostgREST requests all pass this hook.
CREATE TABLE public.tec_pre_request_hook_chain (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  previous_hook regprocedure
);
INSERT INTO public.tec_pre_request_hook_chain(singleton,previous_hook)
SELECT true, to_regprocedure(split_part(setting,'=',2))
FROM pg_db_role_setting s CROSS JOIN LATERAL unnest(s.setconfig) setting
WHERE s.setrole IN (0,(SELECT oid FROM pg_roles WHERE rolname='authenticator'))
  AND setting LIKE 'pgrst.db_pre_request=%'
ORDER BY (s.setrole<>0) DESC LIMIT 1
ON CONFLICT(singleton) DO NOTHING;

CREATE FUNCTION public.tec_enforcement_pre_request() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE prior regprocedure;
BEGIN
  SELECT previous_hook INTO prior FROM public.tec_pre_request_hook_chain WHERE singleton;
  IF prior IS NOT NULL AND prior<>'public.tec_enforcement_pre_request()'::regprocedure THEN
    EXECUTE format('SELECT %s',prior::text);
  END IF;
  PERFORM public.tec_enforcement_assert_active();
END; $$;

DO $$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticator') THEN RAISE EXCEPTION 'PostgREST authenticator role is unavailable.'; END IF;
  IF EXISTS(SELECT 1 FROM public.tec_pre_request_hook_chain WHERE previous_hook IS NOT NULL
      AND previous_hook<>'public.tec_enforcement_pre_request()'::regprocedure) THEN
    -- The old hook is preserved and called first by the new wrapper.
    NULL;
  END IF;
END $$;
ALTER ROLE authenticator SET pgrst.db_pre_request='public.tec_enforcement_pre_request';
NOTIFY pgrst,'reload config';

CREATE FUNCTION public.tec_enforcement_guard_outflow() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor_citizen uuid; restriction public.tec_enforcement_state;
BEGIN
  IF NEW.balance>=OLD.balance OR current_user<>'postgres' OR current_setting('app.owner_balance_adjustment',true)='on' THEN RETURN NEW; END IF;
  SELECT c.id INTO actor_citizen FROM public.citizens c WHERE c.auth_user_id=auth.uid();
  IF actor_citizen IS NULL OR actor_citizen<>NEW.citizen_id THEN RETURN NEW; END IF;
  IF current_setting('app.tec_pending_settlement_authorized',true)='on' THEN RETURN NEW; END IF;
  SELECT * INTO restriction FROM public.tec_enforcement_state s WHERE s.citizen_id=NEW.citizen_id;
  IF FOUND AND restriction.financial_restricted_since IS NOT NULL
     AND (restriction.financial_restricted_until IS NULL OR restriction.financial_restricted_until>clock_timestamp()) THEN
    RAISE EXCEPTION 'New outgoing financial activity is temporarily restricted.' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER tec_enforcement_block_new_outflows BEFORE UPDATE OF balance ON public.citizen_private
  FOR EACH ROW WHEN (NEW.balance<OLD.balance) EXECUTE FUNCTION public.tec_enforcement_guard_outflow();

CREATE FUNCTION public.tec_security_audit_enforcement(p_operation text,p_proposal uuid,p_citizen uuid,p_reason text,
  p_before jsonb DEFAULT '{}'::jsonb,p_after jsonb DEFAULT '{}'::jsonb,p_evidence jsonb DEFAULT '[]'::jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); kind text;
BEGIN
  kind:=public.tec_security_access_kind('submit_actions');
  IF kind IS NULL THEN kind:='system'; END IF;
  INSERT INTO public.tec_enforcement_audit(actor_auth_user_id,actor_kind,operation,proposal_id,subject_citizen_id,
    reason,previous_state,resulting_state,evidence_refs)
  VALUES(actor,kind,p_operation,p_proposal,p_citizen,coalesce(p_reason,''),coalesce(p_before,'{}'::jsonb),coalesce(p_after,'{}'::jsonb),coalesce(p_evidence,'[]'::jsonb));
END; $$;

CREATE FUNCTION public.tec_action_snapshot(p public.tec_action_proposals) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT jsonb_build_object('investigation_id',p.investigation_id,'subject_citizen_id',p.subject_citizen_id,
    'action_type',p.action_type,'action_parameters',p.action_parameters,'evidence_refs',p.evidence_refs,
    'justification',p.justification,'expected_consequences',p.expected_consequences,
    'proposed_duration_seconds',p.proposed_duration_seconds,'version',p.version,'expires_at',p.expires_at);
$$;

CREATE FUNCTION public.tec_action_proposal_create(p_investigation uuid,p_citizen uuid,p_action text,p_parameters jsonb,
  p_evidence_refs jsonb,p_justification text,p_duration_seconds bigint,p_consequences text,p_expires_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE kind text; id uuid; payload jsonb; now_at timestamptz:=clock_timestamp();
BEGIN
  kind:=public.tec_security_require('submit_actions');
  IF p_citizen IS NULL OR NOT EXISTS(SELECT 1 FROM public.citizens c WHERE c.id=p_citizen) OR
     p_action NOT IN ('official_warning','financial_restriction','account_suspension','remove_financial_restriction','restore_account','balance_adjustment','revoke_sessions') OR
     jsonb_typeof(coalesce(p_parameters,'{}'::jsonb))<>'object' OR jsonb_typeof(coalesce(p_evidence_refs,'[]'::jsonb))<>'array' OR
     jsonb_array_length(coalesce(p_evidence_refs,'[]'::jsonb))>100 OR length(btrim(coalesce(p_justification,''))) NOT BETWEEN 10 AND 3000 OR
     length(btrim(coalesce(p_consequences,''))) NOT BETWEEN 10 AND 2000 OR p_expires_at IS NULL OR p_expires_at<=now_at OR
     (p_action IN ('financial_restriction','account_suspension') AND coalesce(p_duration_seconds,0)<=0 AND
       NOT (p_action='account_suspension' AND p_parameters->>'mode'='indefinite' AND p_duration_seconds IS NULL)) OR
     (p_action='account_suspension' AND coalesce(p_parameters->>'mode','') NOT IN ('temporary','indefinite')) OR
     (p_action='account_suspension' AND p_parameters->>'mode'='temporary' AND coalesce(p_duration_seconds,0)<=0) OR
     (p_action='account_suspension' AND p_parameters->>'mode'='indefinite' AND p_duration_seconds IS NOT NULL) OR
     (p_action='balance_adjustment' AND (coalesce((p_parameters->>'amount')::numeric,0)=0 OR p_duration_seconds IS NOT NULL)) OR
     (p_action NOT IN ('financial_restriction','account_suspension') AND p_action<>'balance_adjustment' AND p_duration_seconds IS NOT NULL) THEN
    RAISE EXCEPTION 'Invalid administrative action proposal.' USING ERRCODE='22023';
  END IF;
  IF p_investigation IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.tec_investigation_cases i WHERE i.case_id=p_investigation AND i.subject_citizen_id=p_citizen) THEN
    RAISE EXCEPTION 'Investigation must belong to the proposal subject.' USING ERRCODE='22023';
  END IF;
  IF EXISTS(SELECT 1 FROM public.citizens c JOIN public.moneytree_owners o ON o.citizen_id=c.id WHERE c.id=p_citizen) THEN
    RAISE EXCEPTION 'Owner administrative identity cannot be targeted by citizen enforcement.' USING ERRCODE='42501';
  END IF;
  IF p_action='financial_restriction' AND coalesce(p_parameters->>'scope','')<>'new_outflows' THEN RAISE EXCEPTION 'Financial restriction scope must be new_outflows.' USING ERRCODE='22023'; END IF;
  IF p_action='balance_adjustment' AND length(btrim(coalesce(p_parameters->>'reason','')))<5 THEN RAISE EXCEPTION 'Balance correction requires its own written reason.' USING ERRCODE='22023'; END IF;
  INSERT INTO public.tec_action_proposals(investigation_id,subject_citizen_id,action_type,action_parameters,evidence_refs,
    justification,expected_consequences,proposed_duration_seconds,proposed_by,expires_at)
  VALUES(p_investigation,p_citizen,p_action,p_parameters,coalesce(p_evidence_refs,'[]'::jsonb),btrim(p_justification),
    btrim(p_consequences),p_duration_seconds,auth.uid(),p_expires_at) RETURNING proposal_id INTO id;
  payload:=jsonb_build_object('status','draft','proposal_id',id,'version',1);
  PERFORM public.tec_security_audit_enforcement('proposal_created',id,p_citizen,btrim(p_justification),'{}'::jsonb,payload,p_evidence_refs);
  RETURN payload;
END; $$;

CREATE FUNCTION public.tec_action_proposal_update(p_proposal uuid,p_action text,p_parameters jsonb,p_evidence_refs jsonb,
  p_justification text,p_duration_seconds bigint,p_consequences text,p_expires_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE kind text; item public.tec_action_proposals; before_state jsonb;
BEGIN
  kind:=public.tec_security_require('submit_actions');
  SELECT * INTO item FROM public.tec_action_proposals WHERE proposal_id=p_proposal FOR UPDATE;
  IF NOT FOUND OR (kind<>'owner' AND item.proposed_by<>auth.uid()) THEN RAISE EXCEPTION 'Proposal is unavailable.' USING ERRCODE='42501'; END IF;
  IF item.status NOT IN ('draft','returned_for_revision') THEN RAISE EXCEPTION 'Only draft or returned proposals may be changed.' USING ERRCODE='PT409'; END IF;
  before_state:=public.tec_action_snapshot(item);
  -- Re-run the creation validator through identical field bounds and action invariants.
  IF p_action NOT IN ('official_warning','financial_restriction','account_suspension','remove_financial_restriction','restore_account','balance_adjustment','revoke_sessions') OR
     jsonb_typeof(coalesce(p_parameters,'{}'::jsonb))<>'object' OR jsonb_typeof(coalesce(p_evidence_refs,'[]'::jsonb))<>'array' OR
     jsonb_array_length(coalesce(p_evidence_refs,'[]'::jsonb))>100 OR length(btrim(coalesce(p_justification,''))) NOT BETWEEN 10 AND 3000 OR
     length(btrim(coalesce(p_consequences,''))) NOT BETWEEN 10 AND 2000 OR p_expires_at IS NULL OR p_expires_at<=clock_timestamp() OR
     (p_action='financial_restriction' AND (coalesce(p_parameters->>'scope','')<>'new_outflows' OR coalesce(p_duration_seconds,0)<=0)) OR
     (p_action='account_suspension' AND ((p_parameters->>'mode'='temporary' AND coalesce(p_duration_seconds,0)<=0) OR
       (p_parameters->>'mode'='indefinite' AND p_duration_seconds IS NOT NULL) OR coalesce(p_parameters->>'mode','') NOT IN ('temporary','indefinite'))) OR
     (p_action='balance_adjustment' AND (coalesce((p_parameters->>'amount')::numeric,0)=0 OR length(btrim(coalesce(p_parameters->>'reason','')))<5 OR p_duration_seconds IS NOT NULL)) OR
     (p_action NOT IN ('financial_restriction','account_suspension') AND p_action<>'balance_adjustment' AND p_duration_seconds IS NOT NULL) THEN
    RAISE EXCEPTION 'Invalid administrative action proposal.' USING ERRCODE='22023'; END IF;
  UPDATE public.tec_action_proposals SET action_type=p_action,action_parameters=p_parameters,evidence_refs=coalesce(p_evidence_refs,'[]'::jsonb),
    justification=btrim(p_justification),proposed_duration_seconds=p_duration_seconds,expected_consequences=btrim(p_consequences),
    expires_at=p_expires_at,status='draft',version=version+1,approval_snapshot=NULL,approved_by=NULL,approved_at=NULL,modified_at=clock_timestamp()
    WHERE proposal_id=p_proposal RETURNING * INTO item;
  PERFORM public.tec_security_audit_enforcement('proposal_material_change',p_proposal,item.subject_citizen_id,btrim(p_justification),
    before_state,public.tec_action_snapshot(item),item.evidence_refs);
  RETURN jsonb_build_object('proposal_id',p_proposal,'status',item.status,'version',item.version);
END; $$;

CREATE FUNCTION public.tec_action_proposal_submit(p_proposal uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE kind text; item public.tec_action_proposals; before_state jsonb;
BEGIN
  kind:=public.tec_security_require('submit_actions');
  SELECT * INTO item FROM public.tec_action_proposals WHERE proposal_id=p_proposal FOR UPDATE;
  IF NOT FOUND OR (kind<>'owner' AND item.proposed_by<>auth.uid()) THEN RAISE EXCEPTION 'Proposal is unavailable.' USING ERRCODE='42501'; END IF;
  IF item.status NOT IN ('draft','returned_for_revision') THEN RAISE EXCEPTION 'Proposal cannot be submitted in its current state.' USING ERRCODE='PT409'; END IF;
  IF item.expires_at<=clock_timestamp() THEN UPDATE public.tec_action_proposals SET status='expired' WHERE proposal_id=p_proposal; RAISE EXCEPTION 'Proposal expired.' USING ERRCODE='PT409'; END IF;
  before_state:=jsonb_build_object('status',item.status,'version',item.version);
  UPDATE public.tec_action_proposals SET status='awaiting_approval',modified_at=clock_timestamp() WHERE proposal_id=p_proposal RETURNING * INTO item;
  PERFORM public.tec_security_audit_enforcement('proposal_submitted',p_proposal,item.subject_citizen_id,'Submitted for owner review.',before_state,
    jsonb_build_object('status',item.status,'version',item.version),item.evidence_refs);
  RETURN jsonb_build_object('proposal_id',p_proposal,'status',item.status,'version',item.version);
END; $$;

CREATE FUNCTION public.tec_action_proposal_review(p_proposal uuid,p_version integer,p_decision text,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE owner_id uuid; item public.tec_action_proposals; snapshot jsonb; prior jsonb;
BEGIN
  owner_id:=public.tec_authorized_owner();
  IF p_decision NOT IN ('approved','rejected','returned_for_revision') OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 5 AND 2000 THEN
    RAISE EXCEPTION 'Decision and written reason are required.' USING ERRCODE='22023'; END IF;
  SELECT * INTO item FROM public.tec_action_proposals WHERE proposal_id=p_proposal FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Proposal not found.' USING ERRCODE='P0002'; END IF;
  IF item.status<>'awaiting_approval' OR item.version<>p_version OR item.expires_at<=clock_timestamp() THEN
    IF item.expires_at<=clock_timestamp() AND item.status='awaiting_approval' THEN UPDATE public.tec_action_proposals SET status='expired' WHERE proposal_id=p_proposal; END IF;
    RAISE EXCEPTION 'Proposal is stale, expired, or not awaiting approval.' USING ERRCODE='PT409'; END IF;
  snapshot:=public.tec_action_snapshot(item);
  UPDATE public.tec_action_proposals SET status=p_decision,approval_snapshot=CASE WHEN p_decision='approved' THEN snapshot ELSE NULL END,
    approved_by=CASE WHEN p_decision='approved' THEN auth.uid() END,approved_at=CASE WHEN p_decision='approved' THEN clock_timestamp() END,
    modified_at=clock_timestamp() WHERE proposal_id=p_proposal RETURNING * INTO item;
  INSERT INTO public.tec_action_decisions(proposal_id,proposal_version,decision,owner_auth_user_id,reason,reviewed_snapshot)
    VALUES(p_proposal,item.version,p_decision,auth.uid(),btrim(p_reason),snapshot);
  PERFORM public.tec_security_audit_enforcement('owner_'||p_decision,p_proposal,item.subject_citizen_id,btrim(p_reason),
    jsonb_build_object('status','awaiting_approval'),jsonb_build_object('status',p_decision,'version',item.version),item.evidence_refs);
  RETURN jsonb_build_object('proposal_id',p_proposal,'version',item.version,'status',item.status,'approval_snapshot',item.approval_snapshot);
END; $$;

CREATE FUNCTION public.tec_action_proposal_search(p_status text DEFAULT 'awaiting_approval',p_limit integer DEFAULT 50,p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE kind text; total integer; items jsonb;
BEGIN
  kind:=public.tec_security_access_kind('submit_actions');
  IF kind IS NULL THEN RAISE EXCEPTION 'Security proposal access denied.' USING ERRCODE='42501'; END IF;
  IF p_status NOT IN ('all','draft','awaiting_approval','returned_for_revision','approved','rejected','executed','execution_failed','expired') OR p_limit NOT BETWEEN 1 AND 100 OR p_offset NOT BETWEEN 0 AND 100000 THEN
    RAISE EXCEPTION 'Invalid proposal search.' USING ERRCODE='22023'; END IF;
  SELECT count(*)::integer INTO total FROM public.tec_action_proposals p WHERE (p_status='all' OR p.status=p_status)
    AND (kind='owner' OR p.proposed_by=auth.uid());
  SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC),'[]'::jsonb) INTO items FROM (
    SELECT p.proposal_id,p.investigation_id,p.subject_citizen_id,c.public_name,p.action_type,p.action_parameters,p.evidence_refs,
      p.justification,p.expected_consequences,p.proposed_duration_seconds,p.proposed_by,p.status,p.version,p.expires_at,p.created_at,p.modified_at,p.executed_at,kind actor_kind
    FROM public.tec_action_proposals p JOIN public.citizens c ON c.id=p.subject_citizen_id
    WHERE (p_status='all' OR p.status=p_status) AND (kind='owner' OR p.proposed_by=auth.uid())
    ORDER BY p.created_at DESC,p.proposal_id DESC LIMIT p_limit OFFSET p_offset) x;
  PERFORM public.tec_security_audit(kind,'enforcement_proposal_search',NULL,NULL,jsonb_build_object('status',p_status,'limit',p_limit,'offset',p_offset));
  RETURN jsonb_build_object('total',total,'actor_kind',kind,'items',items);
END; $$;

CREATE FUNCTION public.tec_action_proposal_detail(p_proposal uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE kind text; item public.tec_action_proposals; result jsonb;
BEGIN
  kind:=public.tec_security_access_kind('submit_actions');
  IF kind IS NULL THEN RAISE EXCEPTION 'Security proposal access denied.' USING ERRCODE='42501'; END IF;
  SELECT * INTO item FROM public.tec_action_proposals WHERE proposal_id=p_proposal;
  IF NOT FOUND OR (kind<>'owner' AND item.proposed_by<>auth.uid()) THEN RAISE EXCEPTION 'Proposal not found.' USING ERRCODE='P0002'; END IF;
  SELECT to_jsonb(item)||jsonb_build_object('public_name',c.public_name,'decisions',coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.decided_at,d.decision_id)
      FROM public.tec_action_decisions d WHERE d.proposal_id=item.proposal_id),'[]'::jsonb),
    'executions',coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.started_at,a.attempt_id)
      FROM public.tec_action_execution_attempts a WHERE a.proposal_id=item.proposal_id),'[]'::jsonb),
    'warnings',coalesce((SELECT jsonb_agg(to_jsonb(w) ORDER BY w.issued_at) FROM public.tec_official_warnings w WHERE w.proposal_id=item.proposal_id),'[]'::jsonb),
    'enforcement_state',public.tec_enforcement_state_json(item.subject_citizen_id)) INTO result
    FROM public.citizens c WHERE c.id=item.subject_citizen_id;
  PERFORM public.tec_security_audit(kind,'enforcement_proposal_detail',item.subject_citizen_id,p_proposal::text);
  RETURN result;
END; $$;

CREATE FUNCTION public.tec_action_session_revoke_begin(p_proposal uuid,p_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE owner_id uuid; item public.tec_action_proposals; target_user uuid; prior public.tec_action_execution_attempts;
  attempt uuid; snapshot jsonb;
BEGIN
  owner_id:=public.tec_authorized_owner();
  SELECT * INTO item FROM public.tec_action_proposals WHERE proposal_id=p_proposal FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Proposal not found.' USING ERRCODE='P0002'; END IF;
  IF item.status='executed' THEN RETURN jsonb_build_object('status','executed','replayed',true,'proposal_id',p_proposal); END IF;
  IF item.action_type<>'revoke_sessions' OR item.version<>p_version OR item.status NOT IN ('approved','execution_failed') OR
     item.approval_snapshot IS DISTINCT FROM public.tec_action_snapshot(item) OR item.expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION 'Session revocation approval is stale or invalid.' USING ERRCODE='PT409'; END IF;
  SELECT * INTO prior FROM public.tec_action_execution_attempts a WHERE a.proposal_id=p_proposal AND a.proposal_version=item.version
    AND a.status='started' ORDER BY a.started_at DESC LIMIT 1;
  IF prior.attempt_id IS NOT NULL AND prior.started_at>clock_timestamp()-interval '10 minutes' THEN
    SELECT auth_user_id INTO target_user FROM public.citizens WHERE id=item.subject_citizen_id;
    RETURN jsonb_build_object('status','in_progress','attempt_id',prior.attempt_id,'auth_user_id',target_user,'proposal_id',p_proposal,'version',item.version);
  END IF;
  IF prior.attempt_id IS NOT NULL THEN
    UPDATE public.tec_action_execution_attempts SET status='execution_failed',finished_at=clock_timestamp(),
      outcome='{"error":"Previous Auth Admin attempt timed out and can be retried."}'::jsonb WHERE attempt_id=prior.attempt_id;
  END IF;
  SELECT auth_user_id INTO target_user FROM public.citizens WHERE id=item.subject_citizen_id;
  IF target_user IS NULL THEN RAISE EXCEPTION 'Citizen has no linked authentication user.' USING ERRCODE='P0002'; END IF;
  snapshot:=item.approval_snapshot;
  INSERT INTO public.tec_action_execution_attempts(proposal_id,proposal_version,action_snapshot,actor_auth_user_id,action_type,status)
    VALUES(p_proposal,item.version,snapshot,auth.uid(),item.action_type,'started') RETURNING attempt_id INTO attempt;
  PERFORM public.tec_security_audit_enforcement('session_revocation_started',p_proposal,item.subject_citizen_id,
    'Owner approved global refresh-session revocation.',jsonb_build_object('status','approved'),jsonb_build_object('status','started'),item.evidence_refs);
  RETURN jsonb_build_object('status','started','attempt_id',attempt,'auth_user_id',target_user,'proposal_id',p_proposal,'version',item.version);
END; $$;

CREATE FUNCTION public.tec_action_session_revoke_finish(p_proposal uuid,p_version integer,p_attempt uuid,p_success boolean,p_result jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE owner_id uuid; item public.tec_action_proposals; attempt public.tec_action_execution_attempts; final_status text;
BEGIN
  owner_id:=public.tec_authorized_owner();
  SELECT * INTO item FROM public.tec_action_proposals WHERE proposal_id=p_proposal FOR UPDATE;
  IF NOT FOUND OR item.action_type<>'revoke_sessions' OR item.version<>p_version THEN RAISE EXCEPTION 'Execution context is invalid.' USING ERRCODE='PT409'; END IF;
  SELECT * INTO attempt FROM public.tec_action_execution_attempts WHERE attempt_id=p_attempt AND proposal_id=p_proposal AND proposal_version=p_version FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Execution attempt not found.' USING ERRCODE='P0002'; END IF;
  IF attempt.status<>'started' THEN RETURN jsonb_build_object('proposal_id',p_proposal,'attempt_id',p_attempt,'status',attempt.status,'replayed',true); END IF;
  final_status:=CASE WHEN coalesce(p_success,false) THEN 'executed' ELSE 'execution_failed' END;
  UPDATE public.tec_action_execution_attempts SET status=final_status,outcome=coalesce(p_result,'{}'::jsonb),finished_at=clock_timestamp() WHERE attempt_id=p_attempt;
  UPDATE public.tec_action_proposals SET status=final_status,executed_at=CASE WHEN final_status='executed' THEN clock_timestamp() END,
    modified_at=clock_timestamp() WHERE proposal_id=p_proposal;
  PERFORM public.tec_security_audit_enforcement(CASE WHEN p_success THEN 'sessions_revoked' ELSE 'session_revocation_failed' END,
    p_proposal,item.subject_citizen_id,CASE WHEN p_success THEN 'Auth Admin globally revoked refresh sessions.' ELSE 'Auth Admin session revocation failed.' END,
    jsonb_build_object('attempt_id',p_attempt,'status','started'),coalesce(p_result,'{}'::jsonb),item.evidence_refs);
  RETURN jsonb_build_object('proposal_id',p_proposal,'attempt_id',p_attempt,'status',final_status,'result',coalesce(p_result,'{}'::jsonb));
END; $$;

CREATE FUNCTION public.tec_action_proposal_execute(p_proposal uuid,p_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE owner_id uuid; item public.tec_action_proposals; before_state jsonb; after_state jsonb; attempt uuid;
  state_row public.tec_enforcement_state; prior_status text; auth_id uuid; adjustment record; new_until timestamptz;
BEGIN
  owner_id:=public.tec_authorized_owner();
  SELECT * INTO item FROM public.tec_action_proposals WHERE proposal_id=p_proposal FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Proposal not found.' USING ERRCODE='P0002'; END IF;
  IF item.status='executed' THEN RETURN jsonb_build_object('proposal_id',p_proposal,'status','executed','replayed',true,'executed_at',item.executed_at); END IF;
  IF item.version<>p_version OR item.status NOT IN ('approved','execution_failed') OR item.approval_snapshot IS DISTINCT FROM public.tec_action_snapshot(item) OR item.approved_by IS NULL THEN
    RAISE EXCEPTION 'Approval is stale or does not match the exact proposal version.' USING ERRCODE='PT409'; END IF;
  IF item.expires_at<=clock_timestamp() THEN UPDATE public.tec_action_proposals SET status='expired',modified_at=clock_timestamp() WHERE proposal_id=p_proposal; RAISE EXCEPTION 'Proposal expired before execution.' USING ERRCODE='PT409'; END IF;
  IF item.action_type='revoke_sessions' THEN RAISE EXCEPTION 'Session revocation must execute through the TEST-scoped Auth Admin Edge Function.' USING ERRCODE='42501'; END IF;
  before_state:=public.tec_enforcement_state_json(item.subject_citizen_id);
  INSERT INTO public.tec_action_execution_attempts(proposal_id,proposal_version,action_snapshot,actor_auth_user_id,action_type,status)
    VALUES(p_proposal,item.version,item.approval_snapshot,auth.uid(),item.action_type,'started') RETURNING attempt_id INTO attempt;
  BEGIN
    IF item.action_type='official_warning' THEN
      INSERT INTO public.tec_official_warnings(proposal_id,investigation_id,citizen_id,issued_by,reason,evidence_refs)
        VALUES(item.proposal_id,item.investigation_id,item.subject_citizen_id,auth.uid(),item.justification,item.evidence_refs);
      PERFORM public.emit_game_notification(item.subject_citizen_id,'account','Official citizen warning',item.justification,
        'mylife',NULL,'tec-official-warning:'||item.proposal_id::text,NULL,jsonb_build_object('proposal_id',item.proposal_id));
    ELSIF item.action_type='balance_adjustment' THEN
      SELECT * INTO adjustment FROM public.owner_adjust_citizen_balance(item.subject_citizen_id,
        (item.action_parameters->>'amount')::numeric(12,2),item.action_parameters->>'reason','tec-proposal:'||item.proposal_id::text||':'||item.version::text);
      IF adjustment.result NOT IN ('adjusted','duplicate_request') THEN RAISE EXCEPTION 'Approved balance adjustment did not settle.'; END IF;
    ELSIF item.action_type IN ('financial_restriction','account_suspension','remove_financial_restriction','restore_account') THEN
      SELECT * INTO state_row FROM public.tec_enforcement_state WHERE citizen_id=item.subject_citizen_id FOR UPDATE;
      INSERT INTO public.tec_enforcement_state(citizen_id) VALUES(item.subject_citizen_id) ON CONFLICT DO NOTHING;
      SELECT * INTO state_row FROM public.tec_enforcement_state WHERE citizen_id=item.subject_citizen_id FOR UPDATE;
      IF item.action_type='financial_restriction' THEN
        new_until:=clock_timestamp()+make_interval(secs=>item.proposed_duration_seconds);
        UPDATE public.tec_enforcement_state SET financial_restricted_since=clock_timestamp(),financial_restricted_until=new_until,updated_at=clock_timestamp() WHERE citizen_id=item.subject_citizen_id;
        PERFORM public.emit_game_notification(item.subject_citizen_id,'account','Financial activity restricted',
          'New outgoing financial activity is temporarily restricted until '||new_until::text||'. Incoming credits and previously pending settlements can still complete.',
          'mylife',NULL,'tec-financial-restriction:'||item.proposal_id::text,NULL,jsonb_build_object('proposal_id',item.proposal_id,'expires_at',new_until));
      ELSIF item.action_type='remove_financial_restriction' THEN
        IF state_row.financial_restricted_since IS NULL OR (state_row.financial_restricted_until IS NOT NULL AND state_row.financial_restricted_until<=clock_timestamp()) THEN
          RAISE EXCEPTION 'No active financial restriction exists to remove.'; END IF;
        UPDATE public.tec_enforcement_state SET financial_restricted_since=NULL,financial_restricted_until=NULL,updated_at=clock_timestamp() WHERE citizen_id=item.subject_citizen_id;
      ELSIF item.action_type='account_suspension' THEN
        IF state_row.suspended_since IS NOT NULL AND (state_row.suspended_indefinitely OR state_row.suspended_until>clock_timestamp()) THEN RAISE EXCEPTION 'Citizen is already suspended.'; END IF;
        SELECT account_status INTO prior_status FROM public.citizen_private WHERE citizen_id=item.subject_citizen_id FOR UPDATE;
        IF prior_status='suspended' THEN RAISE EXCEPTION 'Existing suspension has no restorable prior state.'; END IF;
        PERFORM set_config('app.tec_enforcement_authorized','on',true);
        UPDATE public.citizen_private SET account_status='suspended' WHERE citizen_id=item.subject_citizen_id;
        PERFORM set_config('app.tec_enforcement_authorized','off',true);
        UPDATE public.tec_enforcement_state SET suspended_since=clock_timestamp(),
          suspended_until=CASE WHEN item.action_parameters->>'mode'='temporary' THEN clock_timestamp()+make_interval(secs=>item.proposed_duration_seconds) END,
          suspended_indefinitely=item.action_parameters->>'mode'='indefinite',account_status_before=prior_status,updated_at=clock_timestamp()
          WHERE citizen_id=item.subject_citizen_id;
      ELSE
        IF state_row.suspended_since IS NULL THEN RAISE EXCEPTION 'Citizen has no recorded suspension to restore.'; END IF;
        SELECT account_status INTO prior_status FROM public.citizen_private WHERE citizen_id=item.subject_citizen_id FOR UPDATE;
        PERFORM set_config('app.tec_enforcement_authorized','on',true);
        UPDATE public.citizen_private SET account_status=coalesce(state_row.account_status_before,'active') WHERE citizen_id=item.subject_citizen_id;
        PERFORM set_config('app.tec_enforcement_authorized','off',true);
        UPDATE public.tec_enforcement_state SET suspended_since=NULL,suspended_until=NULL,suspended_indefinitely=false,account_status_before=NULL,updated_at=clock_timestamp()
          WHERE citizen_id=item.subject_citizen_id;
      END IF;
    ELSE RAISE EXCEPTION 'Unsupported enforcement action.' USING ERRCODE='22023'; END IF;
    after_state:=public.tec_enforcement_state_json(item.subject_citizen_id);
    UPDATE public.tec_action_execution_attempts SET status='executed',outcome=jsonb_build_object('state',after_state),finished_at=clock_timestamp() WHERE attempt_id=attempt;
    UPDATE public.tec_action_proposals SET status='executed',executed_at=clock_timestamp(),modified_at=clock_timestamp() WHERE proposal_id=p_proposal;
    PERFORM public.tec_security_audit_enforcement('action_executed',p_proposal,item.subject_citizen_id,item.justification,before_state,after_state,item.evidence_refs);
    RETURN jsonb_build_object('proposal_id',p_proposal,'attempt_id',attempt,'status','executed','previous_state',before_state,'resulting_state',after_state);
  EXCEPTION WHEN OTHERS THEN
    UPDATE public.tec_action_execution_attempts SET status='execution_failed',outcome=jsonb_build_object('sqlstate',SQLSTATE,'message',left(SQLERRM,500)),finished_at=clock_timestamp() WHERE attempt_id=attempt;
    UPDATE public.tec_action_proposals SET status='execution_failed',modified_at=clock_timestamp() WHERE proposal_id=p_proposal;
    PERFORM public.tec_security_audit_enforcement('action_execution_failed',p_proposal,item.subject_citizen_id,left(SQLERRM,500),before_state,
      jsonb_build_object('status','execution_failed'),item.evidence_refs);
    RETURN jsonb_build_object('proposal_id',p_proposal,'attempt_id',attempt,'status','execution_failed','error','Execution failed; no partial enforcement change was retained.');
  END;
END; $$;

CREATE FUNCTION public.tec_enforcement_authorize_pending_settlement(p_citizen uuid,p_assigned_at timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE restricted_since timestamptz;
BEGIN
  SELECT financial_restricted_since INTO restricted_since FROM public.tec_enforcement_state s WHERE s.citizen_id=p_citizen
    AND s.financial_restricted_since IS NOT NULL AND (s.financial_restricted_until IS NULL OR s.financial_restricted_until>clock_timestamp());
  IF restricted_since IS NULL THEN RETURN false; END IF;
  RETURN p_assigned_at<restricted_since;
END; $$;

-- Preserve already-pending iMap encounters only when they predate the restriction; newly initiated gifts are blocked.
CREATE OR REPLACE FUNCTION public.imap_resolve_encounter(p_encounter_id uuid,p_request_id uuid,p_choice_key text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_user uuid:=auth.uid(); citizen uuid; s public.imap_walk_state; e public.imap_encounters; ch public.imap_encounter_choices;
  v public.imap_encounter_versions; result_outcome jsonb; correct boolean; actor_name text;
  giver_balance numeric(12,2); recipient_balance numeric(12,2); gift_id uuid; uid uuid;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE='28000'; END IF;
  IF p_encounter_id IS NULL OR p_request_id IS NULL OR p_choice_key IS NULL THEN RAISE EXCEPTION 'Encounter id, request id and choice are required.' USING ERRCODE='22023'; END IF;
  SELECT c.id INTO citizen FROM public.citizens c WHERE c.auth_user_id=v_user;
  IF citizen IS NULL THEN RAISE EXCEPTION 'Citizen profile not found.' USING ERRCODE='P0002'; END IF;
  SELECT * INTO s FROM public.imap_walk_state WHERE citizen_id=citizen FOR UPDATE;
  IF s.citizen_id IS NULL THEN RETURN jsonb_build_object('result','not_found','encounter',NULL,'state',public.imap_walk_state_json(citizen)); END IF;
  SELECT * INTO e FROM public.imap_encounters WHERE citizen_id=citizen AND resolve_request_id=p_request_id;
  IF e.id IS NOT NULL THEN
    IF e.id<>p_encounter_id THEN RAISE EXCEPTION 'This request id was already used for a different encounter.' USING ERRCODE='22023'; END IF;
    RETURN jsonb_build_object('result','replayed','encounter',public.imap_encounter_public(e),'state',public.imap_walk_state_json(citizen));
  END IF;
  SELECT * INTO e FROM public.imap_encounters WHERE id=p_encounter_id AND citizen_id=citizen FOR UPDATE;
  IF e.id IS NULL THEN RETURN jsonb_build_object('result','not_found','encounter',NULL,'state',public.imap_walk_state_json(citizen)); END IF;
  IF e.status<>'open' THEN RETURN jsonb_build_object('result','already_resolved','encounter',public.imap_encounter_public(e),'state',public.imap_walk_state_json(citizen)); END IF;
  IF public.tec_enforcement_authorize_pending_settlement(citizen,e.assigned_at) THEN
    PERFORM set_config('app.tec_pending_settlement_authorized','on',true);
  END IF;
  SELECT * INTO ch FROM public.imap_encounter_choices WHERE definition_id=e.definition_id AND version=e.version AND choice_key=p_choice_key;
  IF ch.choice_key IS NULL THEN RETURN jsonb_build_object('result','invalid_choice','encounter',public.imap_encounter_public(e),'state',public.imap_walk_state_json(citizen)); END IF;
  IF e.category='moneytree' AND NOT public.imap_moneytree_valid_for_citizen(citizen,(e.presentation->>'discussion_id')::uuid) THEN
    RETURN jsonb_build_object('result','invalid_choice','encounter',public.imap_encounter_public(e),'state',public.imap_walk_state_json(citizen)); END IF;
  IF e.category='social' AND ch.choice_key='scam' THEN RETURN jsonb_build_object('result','choice_locked','encounter',public.imap_encounter_public(e),'state',public.imap_walk_state_json(citizen)); END IF;
  IF e.category='social' AND ch.choice_key='gift' THEN
    IF e.target_citizen_id IS NULL OR e.target_citizen_id=citizen OR NOT EXISTS(SELECT 1 FROM public.citizen_private WHERE citizen_id=e.target_citizen_id) THEN
      RETURN jsonb_build_object('result','no_recipient','encounter',public.imap_encounter_public(e),'state',public.imap_walk_state_json(citizen)); END IF;
    PERFORM 1 FROM public.citizen_private WHERE citizen_id IN (citizen,e.target_citizen_id) ORDER BY citizen_id FOR UPDATE;
    SELECT balance INTO giver_balance FROM public.citizen_private WHERE citizen_id=citizen;
    IF giver_balance IS NULL OR giver_balance<50 THEN RETURN jsonb_build_object('result','insufficient_funds','encounter',public.imap_encounter_public(e),'state',public.imap_walk_state_json(citizen)); END IF;
    INSERT INTO public.imap_social_gifts(encounter_id,giver_citizen_id,recipient_citizen_id,amount,request_id)
      VALUES(e.id,citizen,e.target_citizen_id,50,p_request_id) ON CONFLICT(encounter_id) DO NOTHING RETURNING id INTO gift_id;
    IF gift_id IS NULL THEN RAISE EXCEPTION 'This gift was already given.' USING ERRCODE='PT409'; END IF;
    PERFORM set_config('app.imap_reward_credit','on',true);
    UPDATE public.citizen_private SET balance=balance-50 WHERE citizen_id=citizen RETURNING balance INTO giver_balance;
    UPDATE public.citizen_private SET balance=balance+50 WHERE citizen_id=e.target_citizen_id RETURNING balance INTO recipient_balance;
    PERFORM set_config('app.imap_reward_credit','off',true);
    UPDATE public.imap_social_gifts SET giver_balance_after=giver_balance,recipient_balance_after=recipient_balance WHERE id=gift_id;
    FOR uid IN SELECT c.auth_user_id FROM public.citizens c WHERE c.id IN (citizen,e.target_citizen_id) AND c.auth_user_id IS NOT NULL LOOP
      PERFORM realtime.send(jsonb_build_object('source','imap_gift'),'balance_changed','citizen-balance:'||uid::text,true);
    END LOOP;
    SELECT c.public_name INTO actor_name FROM public.citizens c WHERE c.id=citizen;
    PERFORM public.emit_game_notification(e.target_citizen_id,'social','You received a gift',coalesce(actor_name,'A citizen')||' gave you $50 on iMap.',
      'profile',citizen,'imap-social-gift:'||e.id::text,citizen,jsonb_build_object('source','imap_social_encounter','amount',50));
  END IF;
  SELECT * INTO v FROM public.imap_encounter_versions WHERE definition_id=e.definition_id AND version=e.version;
  correct:=CASE WHEN v.kind='trivia' THEN ch.is_correct END;
  result_outcome:=jsonb_build_object('result_text',ch.result_text,'correct',correct,'correct_choice_key',CASE WHEN v.kind='trivia' THEN
      (SELECT c.choice_key FROM public.imap_encounter_choices c WHERE c.definition_id=e.definition_id AND c.version=e.version AND c.is_correct) END,
    'simulated',true,'payable',false,'simulated_money',CASE WHEN v.kind='trivia' AND NOT correct THEN 0 ELSE coalesce((ch.outcome->>'simulated_money')::bigint,0) END,
    'simulated_xp',CASE WHEN v.kind='trivia' AND NOT correct THEN 0 ELSE coalesce((ch.outcome->>'simulated_xp')::bigint,0) END,
    'discussion_id',CASE WHEN e.category='moneytree' THEN e.presentation->>'discussion_id' END)
    || CASE WHEN gift_id IS NOT NULL THEN jsonb_build_object('gift',jsonb_build_object('id',gift_id,'amount',50,'balance_after',giver_balance)) ELSE '{}'::jsonb END;
  UPDATE public.imap_encounters SET status='resolved',resolve_request_id=p_request_id,choice_key=ch.choice_key,outcome=result_outcome,resolved_at=now()
    WHERE id=e.id RETURNING * INTO e;
  PERFORM set_config('app.tec_pending_settlement_authorized','off',true);
  IF e.category='social' AND e.target_citizen_id IS NOT NULL AND ch.choice_key='greet' THEN
    SELECT c.public_name INTO actor_name FROM public.citizens c WHERE c.id=citizen;
    PERFORM public.emit_game_notification(e.target_citizen_id,'social','A citizen greeted you',coalesce(actor_name,'A citizen')||' greeted you on iMap.',
      'profile',citizen,'imap-social-greet:'||e.id::text,citizen,jsonb_build_object('source','imap_social_greet'));
  END IF;
  UPDATE public.imap_walk_blocks SET resolved_at=now() WHERE citizen_id=citizen AND reference_id=e.id AND resolved_at IS NULL;
  UPDATE public.imap_walk_state SET version=version+1,updated_at=now() WHERE citizen_id=citizen;
  RETURN jsonb_build_object('result','resolved','encounter',public.imap_encounter_public(e),'state',public.imap_walk_state_json(citizen));
END; $$;

-- Session-level suspension affects all authenticated PostgREST operations, including RPC and direct REST.
CREATE OR REPLACE FUNCTION public.imap_realtime_can_receive_city(p_topic text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT NOT public.tec_enforcement_is_suspended(auth.uid()) AND (p_topic='imap-city:stats' OR p_topic~'^imap-city:[0-7]$')
    AND EXISTS(SELECT 1 FROM public.imap_presence_sessions s JOIN public.citizens c ON c.id=s.citizen_id
      WHERE c.auth_user_id=auth.uid() AND s.ended_at IS NULL AND s.last_seen_at>now()-interval '135 seconds');
$$;
CREATE OR REPLACE FUNCTION public.imap_realtime_can_receive_building(p_topic text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT NOT public.tec_enforcement_is_suspended(auth.uid()) AND p_topic~'^imap-building:[a-z][a-z0-9_-]{1,39}$'
    AND EXISTS(SELECT 1 FROM public.imap_buildings b JOIN public.imap_presence_sessions s ON s.building_key=b.key AND s.location_kind='building'
      WHERE public.imap_catalog_feature_enabled(b.key,'chat') AND p_topic='imap-building:'||b.key AND s.ended_at IS NULL
        AND s.last_seen_at>now()-interval '135 seconds' AND EXISTS(SELECT 1 FROM public.citizens c WHERE c.id=s.citizen_id AND c.auth_user_id=auth.uid()));
$$;
DROP POLICY citizen_receive_own_balance_signal ON realtime.messages;
CREATE POLICY citizen_receive_own_balance_signal ON realtime.messages FOR SELECT TO authenticated USING (
  extension='broadcast' AND NOT public.tec_enforcement_is_suspended((SELECT auth.uid()))
  AND topic='citizen-balance:'||(SELECT auth.uid())::text AND (SELECT realtime.topic())='citizen-balance:'||(SELECT auth.uid())::text);
DROP POLICY imap_walk_receive_own_signal ON realtime.messages;
CREATE POLICY imap_walk_receive_own_signal ON realtime.messages FOR SELECT TO authenticated USING (
  extension='broadcast' AND NOT public.tec_enforcement_is_suspended((SELECT auth.uid()))
  AND topic='imap-walk:'||(SELECT auth.uid())::text AND (SELECT realtime.topic())='imap-walk:'||(SELECT auth.uid())::text);
DROP POLICY imap_events_receive_live ON realtime.messages;
CREATE POLICY imap_events_receive_live ON realtime.messages FOR SELECT TO authenticated USING (
  extension='broadcast' AND topic='imap-events:live' AND topic=(SELECT realtime.topic())
  AND NOT public.tec_enforcement_is_suspended((SELECT auth.uid())));
DROP POLICY imap_presence_receive_live_city ON realtime.messages;
CREATE POLICY imap_presence_receive_live_city ON realtime.messages FOR SELECT TO authenticated USING (
  extension='broadcast' AND topic=(SELECT realtime.topic()) AND (topic='imap-city:stats' OR topic~'^imap-city:[0-7]$')
  AND public.imap_realtime_can_receive_city(topic));
DROP POLICY imap_building_chat_receive ON realtime.messages;
CREATE POLICY imap_building_chat_receive ON realtime.messages FOR SELECT TO authenticated USING (
  extension='broadcast' AND topic=(SELECT realtime.topic()) AND topic~'^imap-building:[a-z][a-z0-9_-]{1,39}$'
  AND public.imap_realtime_can_receive_building(topic));

DO $$
DECLARE f text; sig text;
BEGIN
  FOREACH sig IN ARRAY ARRAY[
    'tec_enforcement_state_json(uuid)','tec_enforcement_financial_restricted(uuid)','tec_enforcement_is_suspended(uuid)',
    'tec_enforcement_assert_active()','tec_enforcement_pre_request()','tec_enforcement_guard_outflow()',
    'tec_security_audit_enforcement(text,uuid,uuid,text,jsonb,jsonb,jsonb)','tec_action_snapshot(public.tec_action_proposals)',
    'tec_action_proposal_create(uuid,uuid,text,jsonb,jsonb,text,bigint,text,timestamptz)',
    'tec_action_proposal_update(uuid,text,jsonb,jsonb,text,bigint,text,timestamptz)','tec_action_proposal_submit(uuid)',
    'tec_action_proposal_review(uuid,integer,text,text)','tec_action_proposal_search(text,integer,integer)',
    'tec_action_proposal_detail(uuid)','tec_action_session_revoke_begin(uuid,integer)','tec_action_session_revoke_finish(uuid,integer,uuid,boolean,jsonb)',
    'tec_action_proposal_execute(uuid,integer)','tec_enforcement_authorize_pending_settlement(uuid,timestamptz)',
    'imap_resolve_encounter(uuid,uuid,text)','imap_realtime_can_receive_city(text)','imap_realtime_can_receive_building(text)']
  LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO postgres',sig);
  END LOOP;
END $$;

REVOKE ALL ON FUNCTION public.tec_enforcement_state_json(uuid),public.tec_enforcement_financial_restricted(uuid),
  public.tec_enforcement_is_suspended(uuid),public.tec_enforcement_assert_active(),public.tec_enforcement_pre_request(),
  public.tec_enforcement_guard_outflow(),public.tec_security_audit_enforcement(text,uuid,uuid,text,jsonb,jsonb,jsonb),
  public.tec_action_snapshot(public.tec_action_proposals),public.tec_enforcement_authorize_pending_settlement(uuid,timestamptz)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.tec_enforcement_pre_request() TO anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.tec_enforcement_assert_active() TO authenticated;
REVOKE ALL ON FUNCTION public.tec_action_proposal_create(uuid,uuid,text,jsonb,jsonb,text,bigint,text,timestamptz),
  public.tec_action_proposal_update(uuid,text,jsonb,jsonb,text,bigint,text,timestamptz),public.tec_action_proposal_submit(uuid),
  public.tec_action_proposal_review(uuid,integer,text,text),public.tec_action_proposal_search(text,integer,integer),
  public.tec_action_proposal_detail(uuid),public.tec_action_proposal_execute(uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.tec_action_session_revoke_begin(uuid,integer),
  public.tec_action_session_revoke_finish(uuid,integer,uuid,boolean,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.tec_action_proposal_create(uuid,uuid,text,jsonb,jsonb,text,bigint,text,timestamptz),
  public.tec_action_proposal_update(uuid,text,jsonb,jsonb,text,bigint,text,timestamptz),public.tec_action_proposal_submit(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.tec_action_proposal_review(uuid,integer,text,text),public.tec_action_proposal_search(text,integer,integer),
  public.tec_action_proposal_detail(uuid),public.tec_action_proposal_execute(uuid,integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.tec_action_session_revoke_begin(uuid,integer),
  public.tec_action_session_revoke_finish(uuid,integer,uuid,boolean,jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.tec_enforcement_is_suspended(uuid),public.imap_realtime_can_receive_city(text),
  public.imap_realtime_can_receive_building(text) TO authenticated;
REVOKE ALL ON FUNCTION public.imap_resolve_encounter(uuid,uuid,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.imap_resolve_encounter(uuid,uuid,text) TO authenticated;

COMMIT;
