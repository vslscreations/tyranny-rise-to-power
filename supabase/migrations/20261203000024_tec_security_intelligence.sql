-- TEC Citizen Management Phase 3: deterministic Security Intelligence.
-- No enforcement actions, balance writes, automatic schedule activation, or private-message access.
BEGIN;

CREATE INDEX IF NOT EXISTS tec_financial_events_reference_lookup
  ON public.tec_financial_balance_events(citizen_id,source_application,settlement_reference) WHERE settlement_reference IS NOT NULL;
CREATE INDEX IF NOT EXISTS tec_lucky7_security_scan
  ON public.lucky7_transaction_history(citizen_id,created_at DESC,id);
CREATE INDEX IF NOT EXISTS tec_imap_reward_security_scan
  ON public.imap_reward_ledger(citizen_id,id DESC);
CREATE INDEX IF NOT EXISTS tec_stock_trade_security_scan
  ON public.stock_market_trades(citizen_id,id DESC);

CREATE TABLE public.tec_security_access_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_auth_user_id uuid,
  actor_citizen_id uuid,
  actor_kind text NOT NULL CHECK(actor_kind IN ('owner','delegate','scheduler')),
  operation text NOT NULL,
  target_citizen_id uuid,
  target_reference text,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX tec_security_access_audit_page ON public.tec_security_access_audit(occurred_at DESC,id DESC);
CREATE INDEX tec_security_access_audit_target ON public.tec_security_access_audit(target_citizen_id,occurred_at DESC,id DESC);

CREATE TABLE public.tec_security_delegations (
  auth_user_id uuid PRIMARY KEY,
  scopes text[] NOT NULL CHECK(scopes <@ ARRAY['read_flags','read_evidence','scan','draft_cases','append_findings']::text[]),
  granted_by uuid NOT NULL,
  granted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz,
  revoked_at timestamptz,
  revoke_reason text,
  grant_reason text NOT NULL CHECK(length(btrim(grant_reason)) BETWEEN 5 AND 500)
);
CREATE TABLE public.tec_security_delegation_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  auth_user_id uuid NOT NULL,
  actor_auth_user_id uuid NOT NULL,
  operation text NOT NULL CHECK(operation IN ('grant','update','revoke')),
  scopes text[] NOT NULL,
  reason text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE public.tec_security_rule_configs (
  rule_key text PRIMARY KEY,
  rule_version integer NOT NULL DEFAULT 1 CHECK(rule_version>0),
  enabled boolean NOT NULL DEFAULT true,
  thresholds jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(thresholds)='object'),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  update_reason text NOT NULL DEFAULT 'Initial conservative investigation thresholds.'
);
CREATE TABLE public.tec_security_config_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  rule_key text NOT NULL REFERENCES public.tec_security_rule_configs(rule_key),
  old_version integer NOT NULL,
  new_version integer NOT NULL,
  old_thresholds jsonb NOT NULL,
  new_thresholds jsonb NOT NULL,
  enabled boolean NOT NULL,
  actor_auth_user_id uuid NOT NULL,
  reason text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO public.tec_security_rule_configs(rule_key,thresholds) VALUES
 ('transfers_frequency','{"gifts_per_pair_24h":6,"gifts_per_citizen_24h":12}'::jsonb),
 ('transfers_funnel','{"recent_account_days":30,"minimum_new_senders":3,"minimum_received_amount":500,"concentration_ratio":0.75}'::jsonb),
 ('casino_unusual_payout','{"minimum_payout":500,"payout_to_wager_ratio":8}'::jsonb),
 ('moneytree_recycled_content','{"minimum_words":80,"window_days":30}'::jsonb),
 ('account_restriction_churn','{"minimum_changes_7d":3}'::jsonb);
INSERT INTO public.tec_security_rule_configs(rule_key) VALUES
 ('financial_balance_discrepancy'),('financial_unverified_wallet_change'),('financial_duplicate_settlement_reference'),
 ('financial_missing_settlement_reference'),('casino_settlement_mismatch'),('stock_settlement_mismatch'),
 ('gameplay_reward_configuration_mismatch'),('gameplay_encounter_payment_without_activity'),
 ('gameplay_lap_payment_without_activity'),('gameplay_duplicate_encounter_payment'),
 ('moneytree_reward_without_approved_submission'),('transfers_gift_concentration'),('transfers_repeated_pair'),('transfers_unusual_frequency'),
 ('transfers_recent_account_funnel') ON CONFLICT(rule_key) DO NOTHING;

CREATE TABLE public.tec_security_scan_control (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  last_citizen_id uuid,
  cycle bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO public.tec_security_scan_control DEFAULT VALUES;
CREATE TABLE public.tec_security_subject_scan_state (
  citizen_id uuid PRIMARY KEY REFERENCES public.citizens(id) ON DELETE CASCADE,
  last_scanned_at timestamptz NOT NULL,
  last_scan_id uuid NOT NULL,
  last_financial_event_id bigint NOT NULL DEFAULT 0
);
CREATE TABLE public.tec_security_scan_runs (
  scan_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requested_by uuid,
  requested_kind text NOT NULL CHECK(requested_kind IN ('owner','delegate','scheduler')),
  scan_mode text NOT NULL CHECK(scan_mode IN ('incremental','citizen')),
  subject_citizen_id uuid,
  requested_limit integer NOT NULL,
  status text NOT NULL CHECK(status IN ('running','completed','failed','skipped_concurrent')),
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  finished_at timestamptz,
  scanned_citizens integer NOT NULL DEFAULT 0,
  flags_created integer NOT NULL DEFAULT 0,
  flags_updated integer NOT NULL DEFAULT 0,
  coverage jsonb NOT NULL DEFAULT '{}'::jsonb,
  failure text
);
CREATE INDEX tec_security_scan_runs_page ON public.tec_security_scan_runs(started_at DESC,scan_id DESC);

CREATE TABLE public.tec_security_flags (
  flag_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  citizen_id uuid NOT NULL REFERENCES public.citizens(id) ON DELETE CASCADE,
  rule_key text NOT NULL REFERENCES public.tec_security_rule_configs(rule_key),
  rule_version integer NOT NULL CHECK(rule_version>0),
  severity text NOT NULL CHECK(severity IN ('critical','high','medium','informational')),
  evidence_quality text NOT NULL CHECK(evidence_quality IN ('verified_rule_violation','statistical_anomaly','incomplete_historical_evidence')),
  status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','in_review','awaiting_owner_review','resolved','dismissed')),
  detected_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  first_detected_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_detected_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  explanation text NOT NULL,
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(evidence)='object'),
  related_citizens uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  fingerprint text NOT NULL CHECK(length(fingerprint) BETWEEN 1 AND 240),
  source_scan_id uuid REFERENCES public.tec_security_scan_runs(scan_id),
  reviewed_by uuid,
  reviewed_at timestamptz,
  UNIQUE(rule_key,citizen_id,fingerprint)
);
CREATE INDEX tec_security_flags_queue ON public.tec_security_flags(status,severity,detected_at DESC,flag_id DESC);
CREATE INDEX tec_security_flags_subject ON public.tec_security_flags(citizen_id,detected_at DESC,flag_id DESC);
CREATE INDEX tec_security_flags_rule ON public.tec_security_flags(rule_key,detected_at DESC,flag_id DESC);

CREATE TABLE public.tec_security_flag_history (
  history_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  flag_id uuid NOT NULL REFERENCES public.tec_security_flags(flag_id) ON DELETE RESTRICT,
  actor_auth_user_id uuid,
  operation text NOT NULL CHECK(operation IN ('detected','refreshed','status_changed','case_linked')),
  previous_status text,
  new_status text,
  reason text,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX tec_security_flag_history_page ON public.tec_security_flag_history(flag_id,history_id DESC);

CREATE TABLE public.tec_investigation_cases (
  case_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_citizen_id uuid NOT NULL REFERENCES public.citizens(id) ON DELETE RESTRICT,
  related_citizens uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','investigating','awaiting_owner_review','resolved','dismissed')),
  findings text,
  recommendation text,
  created_by uuid NOT NULL,
  modified_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  modified_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  resolved_at timestamptz,
  CHECK(resolved_at IS NULL OR status IN ('resolved','dismissed'))
);
CREATE INDEX tec_investigation_cases_queue ON public.tec_investigation_cases(status,modified_at DESC,case_id DESC);
CREATE INDEX tec_investigation_cases_subject ON public.tec_investigation_cases(subject_citizen_id,modified_at DESC,case_id DESC);
CREATE TABLE public.tec_investigation_case_flags (
  case_id uuid NOT NULL REFERENCES public.tec_investigation_cases(case_id) ON DELETE RESTRICT,
  flag_id uuid NOT NULL REFERENCES public.tec_security_flags(flag_id) ON DELETE RESTRICT,
  PRIMARY KEY(case_id,flag_id)
);
CREATE TABLE public.tec_investigation_case_history (
  history_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  case_id uuid NOT NULL REFERENCES public.tec_investigation_cases(case_id) ON DELETE RESTRICT,
  actor_auth_user_id uuid NOT NULL,
  actor_kind text NOT NULL CHECK(actor_kind IN ('owner','delegate')),
  event_type text NOT NULL CHECK(event_type IN ('created','note','finding','recommendation','status_changed','evidence_linked','flag_linked')),
  content text,
  previous_status text,
  new_status text,
  evidence_refs jsonb NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(evidence_refs)='array'),
  reason text,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX tec_investigation_case_history_page ON public.tec_investigation_case_history(case_id,history_id DESC);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['tec_security_access_audit','tec_security_delegations','tec_security_delegation_audit',
    'tec_security_rule_configs','tec_security_config_audit','tec_security_scan_control','tec_security_subject_scan_state',
    'tec_security_scan_runs','tec_security_flags','tec_security_flag_history','tec_investigation_cases',
    'tec_investigation_case_flags','tec_investigation_case_history'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role',t);
  END LOOP;
END $$;

CREATE FUNCTION public.tec_security_access_kind(p_scope text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NULL; END IF;
  IF EXISTS(SELECT 1 FROM public.citizens c JOIN public.moneytree_owners o ON o.citizen_id=c.id WHERE c.auth_user_id=auth.uid()) THEN RETURN 'owner'; END IF;
  IF EXISTS(SELECT 1 FROM public.tec_security_delegations d WHERE d.auth_user_id=auth.uid() AND d.revoked_at IS NULL
      AND (d.expires_at IS NULL OR d.expires_at>clock_timestamp()) AND p_scope=ANY(d.scopes)) THEN RETURN 'delegate'; END IF;
  RETURN NULL;
END; $$;
REVOKE ALL ON FUNCTION public.tec_security_access_kind(text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.tec_security_require(p_scope text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE k text;
BEGIN
  k:=public.tec_security_access_kind(p_scope);
  IF k IS NULL THEN RAISE EXCEPTION 'Security Intelligence access denied.' USING ERRCODE='42501'; END IF;
  RETURN k;
END; $$;
REVOKE ALL ON FUNCTION public.tec_security_require(text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.tec_security_audit(p_kind text,p_operation text,p_citizen uuid DEFAULT NULL,p_reference text DEFAULT NULL,p_detail jsonb DEFAULT '{}'::jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); citizen uuid; actual_kind text:=p_kind;
BEGIN
  SELECT c.id INTO citizen FROM public.citizens c WHERE c.auth_user_id=actor;
  IF actual_kind='scheduler' THEN actor:=NULL; citizen:=NULL; END IF;
  INSERT INTO public.tec_security_access_audit(actor_auth_user_id,actor_citizen_id,actor_kind,operation,target_citizen_id,target_reference,detail)
  VALUES(actor,citizen,actual_kind,p_operation,p_citizen,p_reference,coalesce(p_detail,'{}'::jsonb));
END; $$;
REVOKE ALL ON FUNCTION public.tec_security_audit(text,text,uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.tec_security_delegate(p_auth_user_id uuid,p_scopes text[],p_expires_at timestamptz,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE owner_id uuid; old public.tec_security_delegations; op text; clean_scopes text[];
BEGIN
  owner_id:=public.tec_authorized_owner(); clean_scopes:=ARRAY(SELECT DISTINCT x FROM unnest(coalesce(p_scopes,ARRAY[]::text[])) x ORDER BY x);
  IF p_auth_user_id IS NULL OR cardinality(clean_scopes)=0 OR NOT clean_scopes <@ ARRAY['read_flags','read_evidence','scan','draft_cases','append_findings']::text[]
    OR p_expires_at IS NOT NULL AND p_expires_at<=clock_timestamp() OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 5 AND 500 THEN
    RAISE EXCEPTION 'Invalid security delegation.' USING ERRCODE='22023'; END IF;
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

CREATE FUNCTION public.tec_security_revoke_delegate(p_auth_user_id uuid,p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE owner_id uuid; d public.tec_security_delegations;
BEGIN
  owner_id:=public.tec_authorized_owner();
  IF length(btrim(coalesce(p_reason,''))) NOT BETWEEN 5 AND 500 THEN RAISE EXCEPTION 'A reason is required.' USING ERRCODE='22023'; END IF;
  SELECT * INTO d FROM public.tec_security_delegations WHERE auth_user_id=p_auth_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Delegation not found.' USING ERRCODE='P0002'; END IF;
  UPDATE public.tec_security_delegations SET revoked_at=clock_timestamp(),revoke_reason=btrim(p_reason) WHERE auth_user_id=p_auth_user_id;
  INSERT INTO public.tec_security_delegation_audit(auth_user_id,actor_auth_user_id,operation,scopes,reason)
    VALUES(p_auth_user_id,auth.uid(),'revoke',d.scopes,btrim(p_reason));
  PERFORM public.tec_security_audit('owner','security_delegation_revoke',NULL,p_auth_user_id::text,jsonb_build_object('reason',p_reason));
END; $$;

CREATE FUNCTION public.tec_security_rule_config_set(p_rule_key text,p_enabled boolean,p_thresholds jsonb,p_expected_version integer,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE owner_id uuid; old public.tec_security_rule_configs; next_version integer;
BEGIN
  owner_id:=public.tec_authorized_owner();
  IF p_rule_key NOT IN ('transfers_frequency','transfers_funnel','casino_unusual_payout','moneytree_recycled_content','account_restriction_churn')
    OR jsonb_typeof(p_thresholds)<>'object' OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 5 AND 500 THEN RAISE EXCEPTION 'Invalid security rule configuration.' USING ERRCODE='22023'; END IF;
  SELECT * INTO old FROM public.tec_security_rule_configs WHERE rule_key=p_rule_key FOR UPDATE;
  IF old.rule_key IS NULL OR old.rule_version<>p_expected_version THEN RAISE EXCEPTION 'Security rule configuration changed; refresh and retry.' USING ERRCODE='PT409'; END IF;
  IF p_rule_key='transfers_frequency' AND (coalesce((p_thresholds->>'gifts_per_pair_24h')::integer,0) NOT BETWEEN 2 AND 100 OR coalesce((p_thresholds->>'gifts_per_citizen_24h')::integer,0) NOT BETWEEN 2 AND 500)
   OR p_rule_key='transfers_funnel' AND (coalesce((p_thresholds->>'recent_account_days')::integer,0) NOT BETWEEN 1 AND 365 OR coalesce((p_thresholds->>'minimum_new_senders')::integer,0) NOT BETWEEN 2 AND 100 OR coalesce((p_thresholds->>'minimum_received_amount')::numeric,0)<0 OR coalesce((p_thresholds->>'concentration_ratio')::numeric,0) NOT BETWEEN 0.5 AND 1)
   OR p_rule_key='casino_unusual_payout' AND (coalesce((p_thresholds->>'minimum_payout')::numeric,0)<0 OR coalesce((p_thresholds->>'payout_to_wager_ratio')::numeric,0) NOT BETWEEN 1 AND 10000)
   OR p_rule_key='moneytree_recycled_content' AND (coalesce((p_thresholds->>'minimum_words')::integer,0) NOT BETWEEN 20 AND 1000 OR coalesce((p_thresholds->>'window_days')::integer,0) NOT BETWEEN 1 AND 90)
   OR p_rule_key='account_restriction_churn' AND coalesce((p_thresholds->>'minimum_changes_7d')::integer,0) NOT BETWEEN 2 AND 100 THEN
    RAISE EXCEPTION 'Threshold value is outside its allowed range.' USING ERRCODE='22023'; END IF;
  next_version:=old.rule_version+1;
  UPDATE public.tec_security_rule_configs SET enabled=p_enabled,thresholds=p_thresholds,rule_version=next_version,updated_by=owner_id,updated_at=clock_timestamp(),update_reason=btrim(p_reason) WHERE rule_key=p_rule_key;
  INSERT INTO public.tec_security_config_audit(rule_key,old_version,new_version,old_thresholds,new_thresholds,enabled,actor_auth_user_id,reason)
    VALUES(p_rule_key,old.rule_version,next_version,old.thresholds,p_thresholds,p_enabled,auth.uid(),btrim(p_reason));
  PERFORM public.tec_security_audit('owner','security_rule_config',NULL,p_rule_key,jsonb_build_object('version',next_version,'enabled',p_enabled,'reason',p_reason));
  RETURN jsonb_build_object('rule_key',p_rule_key,'rule_version',next_version,'enabled',p_enabled,'thresholds',p_thresholds);
END; $$;

CREATE FUNCTION public.tec_security_add_flag(p_scan uuid,p_citizen uuid,p_rule text,p_severity text,p_quality text,p_explanation text,p_evidence jsonb,p_related uuid[],p_fingerprint text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE cfg public.tec_security_rule_configs; f uuid; inserted boolean;
BEGIN
  SELECT * INTO cfg FROM public.tec_security_rule_configs WHERE rule_key=p_rule AND enabled;
  IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO public.tec_security_flags(citizen_id,rule_key,rule_version,severity,evidence_quality,explanation,evidence,related_citizens,fingerprint,source_scan_id)
  VALUES(p_citizen,p_rule,cfg.rule_version,p_severity,p_quality,p_explanation,coalesce(p_evidence,'{}'::jsonb),coalesce(p_related,ARRAY[]::uuid[]),p_fingerprint,p_scan)
  ON CONFLICT(rule_key,citizen_id,fingerprint) DO UPDATE SET last_detected_at=clock_timestamp(),source_scan_id=excluded.source_scan_id,
    evidence=excluded.evidence,related_citizens=excluded.related_citizens
  RETURNING flag_id,(xmax=0) INTO f,inserted;
  INSERT INTO public.tec_security_flag_history(flag_id,actor_auth_user_id,operation,detail)
    VALUES(f,auth.uid(),CASE WHEN inserted THEN 'detected' ELSE 'refreshed' END,jsonb_build_object('rule',p_rule,'quality',p_quality,'scan_id',p_scan));
  RETURN CASE WHEN inserted THEN 'created' ELSE 'updated' END;
END; $$;

CREATE FUNCTION public.tec_security_scan_execute(p_citizen uuid,p_limit integer,p_kind text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE run uuid:=gen_random_uuid(); actor uuid:=auth.uid(); lock_ok boolean; subject record; event record;
  cursor_id uuid; scanned integer:=0; created integer:=0; refreshed integer:=0; outcome text; scan_from timestamptz;
  before_balance numeric; expected_balance numeric; discrepancy numeric; config jsonb; related uuid[]; recent_count integer;
  expected numeric; source_ok boolean; totals jsonb:='{}'::jsonb; run_result jsonb;
BEGIN
  INSERT INTO public.tec_security_scan_runs(scan_id,requested_by,requested_kind,scan_mode,subject_citizen_id,requested_limit,status)
    VALUES(run,actor,p_kind,CASE WHEN p_citizen IS NULL THEN 'incremental' ELSE 'citizen' END,p_citizen,p_limit,'running');
  IF NOT pg_try_advisory_xact_lock(hashtextextended('tec_security_scanner_v1',0)) THEN
    UPDATE public.tec_security_scan_runs SET status='skipped_concurrent',finished_at=clock_timestamp() WHERE scan_id=run;
    RETURN jsonb_build_object('scan_id',run,'status','skipped_concurrent','scanned_citizens',0);
  END IF;
  BEGIN
    IF p_citizen IS NULL THEN
      SELECT last_citizen_id INTO cursor_id FROM public.tec_security_scan_control WHERE singleton FOR UPDATE;
      FOR subject IN SELECT c.id citizen_id FROM public.citizens c WHERE cursor_id IS NULL OR c.id>cursor_id ORDER BY c.id LIMIT p_limit LOOP
        totals:=public.tec_security_scan_subject(run,subject.citizen_id,p_kind,totals);
        scanned:=scanned+1; cursor_id:=subject.citizen_id;
      END LOOP;
      UPDATE public.tec_security_scan_control SET last_citizen_id=CASE WHEN scanned<p_limit THEN NULL ELSE cursor_id END,
        cycle=cycle+CASE WHEN scanned<p_limit THEN 1 ELSE 0 END,updated_at=clock_timestamp() WHERE singleton;
    ELSE
      IF NOT EXISTS(SELECT 1 FROM public.citizens WHERE id=p_citizen) THEN RAISE EXCEPTION 'Citizen not found.' USING ERRCODE='P0002'; END IF;
      totals:=public.tec_security_scan_subject(run,p_citizen,p_kind,totals); scanned:=1;
    END IF;
    SELECT count(*) FILTER(WHERE h.operation='detected')::integer,count(*) FILTER(WHERE h.operation='refreshed')::integer
      INTO created,refreshed FROM public.tec_security_flag_history h WHERE h.detail->>'scan_id'=run::text;
    UPDATE public.tec_security_scan_runs SET status='completed',finished_at=clock_timestamp(),scanned_citizens=scanned,
      flags_created=created,flags_updated=refreshed,coverage=jsonb_build_object('incremental_cursor',cursor_id,'window_days',90,'source_limit_per_citizen',500)
      WHERE scan_id=run;
    PERFORM public.tec_security_audit(p_kind,'security_scan',p_citizen,run::text,jsonb_build_object('limit',p_limit,'scanned',scanned));
    RETURN jsonb_build_object('scan_id',run,'status','completed','scanned_citizens',scanned,'flags_created',created,'flags_updated',refreshed);
  EXCEPTION WHEN OTHERS THEN
    UPDATE public.tec_security_scan_runs SET status='failed',finished_at=clock_timestamp(),failure=left(SQLSTATE||': '||SQLERRM,500) WHERE scan_id=run;
    PERFORM public.tec_security_audit(p_kind,'security_scan_failed',p_citizen,run::text,jsonb_build_object('sqlstate',SQLSTATE,'message',left(SQLERRM,240)));
    RETURN jsonb_build_object('scan_id',run,'status','failed','error','The scan failed; its batch was rolled back and can be retried.');
  END;
END; $$;

-- Internal subject scan. Each pass uses a 90-day evidence window, an overlap for late commits,
-- and a hard 500-row ceiling per source per citizen. It is invoked only by the bounded scanner.
CREATE FUNCTION public.tec_security_scan_subject(p_scan uuid,p_citizen uuid,p_kind text,p_metrics jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE old_scan timestamptz; from_at timestamptz; current_balance numeric; opening public.tec_financial_opening_balances%ROWTYPE;
  expected_balance numeric; delta numeric; event_row record; source_ok boolean; expected numeric; reward record; config jsonb;
  pair record; sender_ids uuid[]; repeated record; restriction_count integer; threshold integer; recent_count integer; financial_cursor bigint;
BEGIN
  SELECT last_scanned_at,last_financial_event_id INTO old_scan,financial_cursor FROM public.tec_security_subject_scan_state WHERE citizen_id=p_citizen FOR UPDATE;
  from_at:=greatest(coalesce(old_scan,clock_timestamp()-interval '90 days')-interval '2 minutes',clock_timestamp()-interval '90 days');
  IF financial_cursor IS NULL THEN
    SELECT coalesce(max(id) FILTER(WHERE event_kind='opening_balance'),0) INTO financial_cursor FROM public.tec_financial_balance_events WHERE citizen_id=p_citizen;
  END IF;
  SELECT cp.balance INTO current_balance FROM public.citizen_private cp WHERE cp.citizen_id=p_citizen;
  SELECT * INTO opening FROM public.tec_financial_opening_balances WHERE citizen_id=p_citizen;
  IF opening.citizen_id IS NOT NULL THEN
    SELECT opening.balance+coalesce(sum(fbx.amount),0) INTO expected_balance FROM public.tec_financial_balance_events fbx
      WHERE fbx.citizen_id=p_citizen AND fbx.event_kind='balance_change' AND fbx.id>opening.through_event_id;
  ELSE
    SELECT sum(fbx.amount) INTO expected_balance FROM public.tec_financial_balance_events fbx WHERE fbx.citizen_id=p_citizen;
  END IF;
  IF current_balance IS NOT NULL AND expected_balance IS NOT NULL AND current_balance<>expected_balance THEN
    delta:=round(current_balance-expected_balance,2);
    PERFORM public.tec_security_add_flag(p_scan,p_citizen,'financial_balance_discrepancy','high',
      CASE WHEN opening.citizen_id IS NULL THEN 'incomplete_historical_evidence' ELSE 'statistical_anomaly' END,
      'Current wallet differs from the reconstructed balance. This is an investigation signal; historical coverage is incomplete before the recorded opening snapshot.',
      jsonb_build_object('authoritative_balance',current_balance,'expected_balance',expected_balance,'difference',delta,'opening_balance',opening.balance,'coverage_start',opening.verified_at),ARRAY[]::uuid[],
      'balance:'||current_balance::text||':expected:'||expected_balance::text);
  END IF;
  FOR event_row IN SELECT * FROM public.tec_financial_balance_events x WHERE x.citizen_id=p_citizen AND x.event_kind='balance_change'
      AND x.id>financial_cursor ORDER BY x.id ASC LIMIT 500 LOOP
    financial_cursor:=event_row.id;
    source_ok:=CASE event_row.source_application
      WHEN 'administration' THEN EXISTS(SELECT 1 FROM public.owner_balance_adjustments x WHERE x.id::text=event_row.settlement_reference AND x.target_citizen_id=p_citizen AND x.amount=event_row.amount)
      WHEN 'casino' THEN EXISTS(SELECT 1 FROM public.lucky7_transaction_history x WHERE x.id::text=event_row.settlement_reference AND x.citizen_id=p_citizen AND x.net_change=event_row.amount AND x.status='posted')
      WHEN 'stock_exchange' THEN EXISTS(SELECT 1 FROM public.stock_market_trades x WHERE x.id::text=event_row.settlement_reference AND x.citizen_id=p_citizen AND (CASE WHEN x.side='buy' THEN -x.net_amount ELSE x.net_amount END)=event_row.amount)
      WHEN 'store' THEN EXISTS(SELECT 1 FROM public.store_purchases x WHERE x.id::text=event_row.settlement_reference AND x.citizen_id=p_citizen AND -x.final_amount=event_row.amount)
      WHEN 'moneytree' THEN EXISTS(SELECT 1 FROM public.moneytree_reward_ledger x WHERE x.id::text=event_row.settlement_reference AND x.citizen_id=p_citizen AND x.amount=event_row.amount)
        OR EXISTS(SELECT 1 FROM public.moneytree_clock_in_claims x WHERE x.id::text=event_row.settlement_reference AND x.citizen_id=p_citizen AND x.reward_amount=event_row.amount)
      WHEN 'imap' THEN EXISTS(SELECT 1 FROM public.imap_reward_ledger x WHERE x.id::text=event_row.settlement_reference AND x.citizen_id=p_citizen AND (x.cash=event_row.amount OR -x.debit=event_row.amount))
        OR EXISTS(SELECT 1 FROM public.imap_social_gifts x WHERE x.id::text=event_row.settlement_reference AND ((x.giver_citizen_id=p_citizen AND -x.amount=event_row.amount) OR (x.recipient_citizen_id=p_citizen AND x.amount=event_row.amount)))
      WHEN 'leveling' THEN EXISTS(SELECT 1 FROM public.citizen_level_rewards x WHERE x.citizen_id=p_citizen AND x.xp_event_id::text=event_row.settlement_reference AND x.amount=event_row.amount)
      ELSE false END;
    IF event_row.attribution<>'source_ledger' OR NOT source_ok THEN
      PERFORM public.tec_security_add_flag(p_scan,p_citizen,'financial_unverified_wallet_change','medium',
        CASE WHEN opening.citizen_id IS NULL THEN 'incomplete_historical_evidence' ELSE 'statistical_anomaly' END,
        'Wallet change has no matching independently verifiable settlement record in the available source tables.',
        jsonb_build_object('transaction_id',event_row.id,'amount',event_row.amount,'application',event_row.source_application,'category',event_row.transaction_category,'settlement_reference',event_row.settlement_reference,'attribution',event_row.attribution,'previous_balance',event_row.previous_balance,'resulting_balance',event_row.resulting_balance),ARRAY[]::uuid[],'financial-event:'||event_row.id::text);
    END IF;
    IF event_row.attribution='source_ledger' AND event_row.settlement_reference IS NULL THEN
      PERFORM public.tec_security_add_flag(p_scan,p_citizen,'financial_missing_settlement_reference','medium','statistical_anomaly',
        'A wallet change is marked as source-attributed but has no settlement reference.',jsonb_build_object('transaction_id',event_row.id,'application',event_row.source_application,'amount',event_row.amount),ARRAY[]::uuid[],'financial-reference:'||event_row.id::text);
    END IF;
    IF event_row.settlement_reference IS NOT NULL AND EXISTS(SELECT 1 FROM public.tec_financial_balance_events x WHERE x.citizen_id=p_citizen AND x.id<>event_row.id AND x.source_application=event_row.source_application AND x.settlement_reference=event_row.settlement_reference) THEN
      PERFORM public.tec_security_add_flag(p_scan,p_citizen,'financial_duplicate_settlement_reference','high','verified_rule_violation',
        'More than one wallet change uses the same source application and settlement reference.',jsonb_build_object('transaction_id',event_row.id,'reference',event_row.settlement_reference,'application',event_row.source_application),ARRAY[]::uuid[],'duplicate-ref:'||event_row.source_application||':'||event_row.settlement_reference);
    END IF;
    IF event_row.source_application='casino' AND event_row.settlement_reference IS NOT NULL THEN
      SELECT l.* INTO reward FROM public.lucky7_transaction_history l WHERE l.id::text=event_row.settlement_reference AND l.citizen_id=p_citizen;
      IF FOUND AND (reward.payout-reward.wager<>reward.net_change OR reward.net_change<>event_row.amount) THEN
        PERFORM public.tec_security_add_flag(p_scan,p_citizen,'casino_settlement_mismatch','high','verified_rule_violation',
          'Casino source receipt and the resulting wallet change disagree.',jsonb_build_object('transaction_id',event_row.id,'casino_id',reward.id,'wager',reward.wager,'payout',reward.payout,'expected_net',reward.payout-reward.wager,'recorded_net',reward.net_change,'wallet_change',event_row.amount),ARRAY[]::uuid[],'casino-mismatch:'||reward.id::text);
      END IF;
    ELSIF event_row.source_application='stock_exchange' AND event_row.settlement_reference IS NOT NULL THEN
      SELECT s.* INTO reward FROM public.stock_market_trades s WHERE s.id::text=event_row.settlement_reference AND s.citizen_id=p_citizen;
      IF FOUND AND (reward.gross_amount<>reward.shares*reward.unit_price OR reward.net_amount<>reward.gross_amount+CASE WHEN reward.side='buy' THEN reward.fee ELSE -reward.fee END
          OR (CASE WHEN reward.side='buy' THEN -reward.net_amount ELSE reward.net_amount END)<>event_row.amount OR reward.balance_after<>event_row.resulting_balance) THEN
        PERFORM public.tec_security_add_flag(p_scan,p_citizen,'stock_settlement_mismatch','high','verified_rule_violation',
          'Stock trade amounts, fees, recorded wallet delta, or resulting balance are inconsistent.',jsonb_build_object('transaction_id',event_row.id,'trade_id',reward.id,'side',reward.side,'shares',reward.shares,'unit_price',reward.unit_price,'gross_amount',reward.gross_amount,'fee',reward.fee,'net_amount',reward.net_amount,'wallet_change',event_row.amount,'resulting_balance',event_row.resulting_balance,'trade_balance_after',reward.balance_after),ARRAY[]::uuid[],'stock-mismatch:'||reward.id::text);
      END IF;
    END IF;
  END LOOP;
  FOR reward IN SELECT r.* FROM public.imap_reward_ledger r WHERE r.citizen_id=p_citizen AND r.created_at>=from_at ORDER BY r.id DESC LIMIT 500 LOOP
    expected:=NULL;
    IF reward.kind='encounter' THEN SELECT cash INTO expected FROM public.imap_reward_tiers WHERE tier=reward.tier;
    ELSE SELECT lap_cash INTO expected FROM public.imap_reward_settings WHERE singleton; END IF;
    IF reward.status='paid' AND expected IS NOT NULL AND reward.cash<>expected THEN
      PERFORM public.tec_security_add_flag(p_scan,p_citizen,'gameplay_reward_configuration_mismatch','high','verified_rule_violation',
        'Paid iMap reward does not match the authoritative reward configuration active in the ledger.',jsonb_build_object('reward_id',reward.id,'kind',reward.kind,'tier',reward.tier,'actual_cash',reward.cash,'configured_cash',expected,'config_version',reward.config_version,'encounter_id',reward.encounter_id),ARRAY[]::uuid[],'imap-reward:'||reward.id::text);
    END IF;
    IF reward.kind='encounter' AND reward.created_at>=clock_timestamp()-interval '400 days' AND NOT EXISTS(SELECT 1 FROM public.imap_encounters x WHERE x.id=reward.encounter_id AND x.citizen_id=p_citizen AND x.status='resolved') THEN
      PERFORM public.tec_security_add_flag(p_scan,p_citizen,'gameplay_encounter_payment_without_activity','high','verified_rule_violation',
        'Encounter payment has no corresponding retained resolved encounter record.',jsonb_build_object('reward_id',reward.id,'encounter_id',reward.encounter_id,'cash',reward.cash,'created_at',reward.created_at),ARRAY[]::uuid[],'encounter-payment:'||reward.id::text);
    ELSIF reward.kind='lap' AND NOT EXISTS(SELECT 1 FROM public.imap_lap_completions x WHERE x.citizen_id=p_citizen AND x.walk_day=reward.walk_day AND x.lap_number=reward.lap_number) THEN
      PERFORM public.tec_security_add_flag(p_scan,p_citizen,'gameplay_lap_payment_without_activity','high','verified_rule_violation',
        'Lap payment has no permanent matching lap completion record.',jsonb_build_object('reward_id',reward.id,'walk_day',reward.walk_day,'lap_number',reward.lap_number,'cash',reward.cash),ARRAY[]::uuid[],'lap-payment:'||reward.id::text);
    END IF;
    IF reward.kind='encounter' AND (SELECT count(*) FROM public.imap_reward_ledger x WHERE x.kind='encounter' AND x.encounter_id=reward.encounter_id)>1 THEN
      PERFORM public.tec_security_add_flag(p_scan,p_citizen,'gameplay_duplicate_encounter_payment','high','verified_rule_violation',
        'More than one reward-ledger row references the same encounter.',jsonb_build_object('encounter_id',reward.encounter_id,'reward_id',reward.id),ARRAY[]::uuid[],'duplicate-encounter:'||reward.encounter_id::text);
    END IF;
  END LOOP;
  FOR reward IN SELECT m.* FROM public.moneytree_reward_ledger m WHERE m.citizen_id=p_citizen AND m.created_at>=from_at ORDER BY m.created_at DESC LIMIT 500 LOOP
    IF NOT EXISTS(SELECT 1 FROM public.moneytree_contributions c WHERE c.id::text=reward.contribution_key AND c.citizen_id=p_citizen AND c.moderation_state='approved') THEN
      PERFORM public.tec_security_add_flag(p_scan,p_citizen,'moneytree_reward_without_approved_submission','high','verified_rule_violation',
        'MoneyTree reward does not match an approved contribution for this citizen.',jsonb_build_object('reward_id',reward.id,'contribution_key',reward.contribution_key,'amount',reward.amount,'reward_category',reward.reward_category),ARRAY[]::uuid[],'moneytree-reward:'||reward.id::text);
    END IF;
  END LOOP;
  SELECT r.thresholds INTO config FROM public.tec_security_rule_configs r WHERE r.rule_key='moneytree_recycled_content' AND r.enabled;
  IF config IS NOT NULL THEN
    FOR repeated IN SELECT md5(lower(regexp_replace(btrim(c.content),'[[:space:]]+',' ','g'))) content_hash,
        array_agg(c.id ORDER BY c.created_at) ids,count(*) n,min(c.created_at) first_at,max(c.created_at) last_at
      FROM public.moneytree_contributions c WHERE c.citizen_id=p_citizen AND c.created_at>=from_at
        AND c.created_at>=clock_timestamp()-make_interval(days=>(config->>'window_days')::integer)
        AND c.word_count >=(config->>'minimum_words')::integer GROUP BY md5(lower(regexp_replace(btrim(c.content),'[[:space:]]+',' ','g'))) HAVING count(*)>1
      ORDER BY count(*) DESC LIMIT 20 LOOP
      PERFORM public.tec_security_add_flag(p_scan,p_citizen,'moneytree_recycled_content','medium','statistical_anomaly',
        'Long MoneyTree submissions contain repeated normalized text. Reuse is a review signal and does not establish misconduct.',jsonb_build_object('content_hash',repeated.content_hash,'submission_ids',to_jsonb(repeated.ids),'count',repeated.n,'first_at',repeated.first_at,'last_at',repeated.last_at),ARRAY[]::uuid[],'recycled-content:'||repeated.content_hash);
    END LOOP;
  END IF;
  SELECT r.thresholds INTO config FROM public.tec_security_rule_configs r WHERE r.rule_key='transfers_frequency' AND r.enabled;
  IF config IS NOT NULL THEN
    FOR pair IN SELECT g.giver_citizen_id,g.recipient_citizen_id,count(*) n,sum(g.amount) amount,
        array_agg(g.id ORDER BY g.created_at DESC) gift_ids,max(g.created_at) last_at
      FROM public.imap_social_gifts g WHERE (g.giver_citizen_id=p_citizen OR g.recipient_citizen_id=p_citizen)
        AND g.created_at>=clock_timestamp()-interval '24 hours' GROUP BY g.giver_citizen_id,g.recipient_citizen_id
      HAVING count(*) >=(config->>'gifts_per_pair_24h')::integer ORDER BY count(*) DESC LIMIT 50 LOOP
      PERFORM public.tec_security_add_flag(p_scan,pair.recipient_citizen_id,'transfers_repeated_pair','medium','statistical_anomaly',
        'Repeated gifts between the same two citizens exceed the configured review threshold.',jsonb_build_object('gift_count',pair.n,'amount',pair.amount,'gift_ids',to_jsonb(pair.gift_ids),'last_at',pair.last_at),ARRAY[pair.giver_citizen_id],'repeated-gifts:'||pair.giver_citizen_id::text||':'||pair.recipient_citizen_id::text||':'||(clock_timestamp()::date)::text);
    END LOOP;
    SELECT count(*)::integer INTO recent_count FROM public.imap_social_gifts g WHERE (g.giver_citizen_id=p_citizen OR g.recipient_citizen_id=p_citizen)
      AND g.created_at>=clock_timestamp()-interval '24 hours';
    IF recent_count >=(config->>'gifts_per_citizen_24h')::integer THEN
      PERFORM public.tec_security_add_flag(p_scan,p_citizen,'transfers_unusual_frequency','medium','statistical_anomaly',
        'Citizen was involved in an unusually high number of gifts during the configured rolling period.',jsonb_build_object('gift_count',recent_count,'window_hours',24),ARRAY[]::uuid[],'gift-frequency:'||p_citizen::text||':'||(clock_timestamp()::date)::text);
    END IF;
  END IF;
  SELECT r.thresholds INTO config FROM public.tec_security_rule_configs r WHERE r.rule_key='transfers_funnel' AND r.enabled;
  IF config IS NOT NULL THEN
    FOR pair IN SELECT g.recipient_citizen_id,count(DISTINCT g.giver_citizen_id) sender_count,sum(g.amount) amount,
        array_agg(DISTINCT g.giver_citizen_id) senders
      FROM public.imap_social_gifts g JOIN public.citizens c ON c.id=g.giver_citizen_id
      WHERE g.recipient_citizen_id=p_citizen AND g.created_at>=clock_timestamp()-interval '30 days'
        AND c.registration_date>=clock_timestamp()-make_interval(days=>(config->>'recent_account_days')::integer)
      GROUP BY g.recipient_citizen_id HAVING count(DISTINCT g.giver_citizen_id)>=(config->>'minimum_new_senders')::integer
        AND sum(g.amount)>=(config->>'minimum_received_amount')::numeric
      ORDER BY sum(g.amount) DESC LIMIT 10 LOOP
      PERFORM public.tec_security_add_flag(p_scan,p_citizen,'transfers_recent_account_funnel','medium','statistical_anomaly',
        'Several recently created accounts sent gifts to this citizen. Transfers alone are not evidence of cheating.',jsonb_build_object('new_sender_count',pair.sender_count,'received_amount',pair.amount,'window_days',30),pair.senders,'new-account-funnel:'||pair.recipient_citizen_id::text||':'||(clock_timestamp()::date)::text);
    END LOOP;
    FOR pair IN SELECT recipient_citizen_id,max(sender_amount) top_amount,sum(sender_amount) total_amount,
        (array_agg(giver_citizen_id ORDER BY sender_amount DESC))[1] top_sender
      FROM (SELECT g.recipient_citizen_id,g.giver_citizen_id,sum(g.amount) sender_amount
        FROM public.imap_social_gifts g WHERE g.recipient_citizen_id=p_citizen
          AND g.created_at>=clock_timestamp()-interval '30 days'
        GROUP BY g.recipient_citizen_id,g.giver_citizen_id) by_sender
      GROUP BY recipient_citizen_id
      HAVING sum(sender_amount)>=(config->>'minimum_received_amount')::numeric
        AND max(sender_amount)/greatest(sum(sender_amount),0.01)>=(config->>'concentration_ratio')::numeric
      LIMIT 10 LOOP
      PERFORM public.tec_security_add_flag(p_scan,p_citizen,'transfers_gift_concentration','medium','statistical_anomaly',
        'A large share of recent gift receipts came from one citizen. Concentration is a review signal, not evidence of misconduct.',
        jsonb_build_object('top_sender_amount',pair.top_amount,'total_received',pair.total_amount,'concentration_ratio',round(pair.top_amount/greatest(pair.total_amount,0.01),4),'window_days',30),
        ARRAY[pair.top_sender],'gift-concentration:'||pair.recipient_citizen_id::text||':'||(clock_timestamp()::date)::text);
    END LOOP;
  END IF;
  SELECT r.thresholds INTO config FROM public.tec_security_rule_configs r WHERE r.rule_key='casino_unusual_payout' AND r.enabled;
  IF config IS NOT NULL THEN
    FOR reward IN SELECT l.* FROM public.lucky7_transaction_history l WHERE l.citizen_id=p_citizen AND l.created_at>=from_at
      AND l.payout>=(config->>'minimum_payout')::numeric AND l.payout/greatest(l.wager,0.01)>=(config->>'payout_to_wager_ratio')::numeric
      ORDER BY l.created_at DESC LIMIT 100 LOOP
      PERFORM public.tec_security_add_flag(p_scan,p_citizen,'casino_unusual_payout','informational','statistical_anomaly',
        'Large payout relative to its recorded wager merits review against the game outcome record.',jsonb_build_object('settlement_id',reward.id,'game_type',reward.game_type,'wager',reward.wager,'payout',reward.payout,'net_change',reward.net_change,'status',reward.status,'result',reward.result),ARRAY[]::uuid[],'casino-payout:'||reward.id::text);
    END LOOP;
  END IF;
  SELECT r.thresholds INTO config FROM public.tec_security_rule_configs r WHERE r.rule_key='account_restriction_churn' AND r.enabled;
  IF config IS NOT NULL THEN
    SELECT count(*)::integer INTO restriction_count FROM public.world_activity a WHERE a.subject_id=p_citizen AND a.entity_type='citizen_private'
      AND a.details->'changed_fields' ? 'account_status' AND a.occurred_at>=clock_timestamp()-interval '7 days';
    IF restriction_count >=(config->>'minimum_changes_7d')::integer THEN
      PERFORM public.tec_security_add_flag(p_scan,p_citizen,'account_restriction_churn','informational','statistical_anomaly',
        'Several recorded account-status changes occurred within seven days. Review the existing administrative history; no authentication or device history is inferred.',jsonb_build_object('status_change_count',restriction_count,'window_days',7),ARRAY[]::uuid[],'status-churn:'||p_citizen::text||':'||(clock_timestamp()::date)::text);
    END IF;
  END IF;
  UPDATE public.tec_security_subject_scan_state SET last_scanned_at=clock_timestamp(),last_scan_id=p_scan,last_financial_event_id=financial_cursor WHERE citizen_id=p_citizen;
  IF NOT FOUND THEN INSERT INTO public.tec_security_subject_scan_state(citizen_id,last_scanned_at,last_scan_id,last_financial_event_id) VALUES(p_citizen,clock_timestamp(),p_scan,financial_cursor); END IF;
  RETURN coalesce(p_metrics,'{}'::jsonb);
END; $$;

CREATE FUNCTION public.tec_security_scan(p_citizen uuid DEFAULT NULL,p_limit integer DEFAULT 250) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE kind text;
BEGIN
  kind:=public.tec_security_require('scan');
  IF p_limit NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Scan batch limit must be between 1 and 500.' USING ERRCODE='22023'; END IF;
  RETURN public.tec_security_scan_execute(p_citizen,p_limit,kind);
END; $$;

-- Scheduling is deliberately opt-in: only a trusted server/pg_cron caller may invoke this function.
-- This migration does not call cron.schedule and therefore does not activate any Production job.
CREATE FUNCTION public.tec_security_scheduled_scan(p_limit integer DEFAULT 250) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  IF current_user NOT IN ('postgres','service_role') THEN RAISE EXCEPTION 'Trusted scheduler role required.' USING ERRCODE='42501'; END IF;
  IF p_limit NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Invalid scheduled scan batch size.' USING ERRCODE='22023'; END IF;
  RETURN public.tec_security_scan_execute(NULL,p_limit,'scheduler');
END; $$;

CREATE FUNCTION public.tec_security_dashboard(p_citizen uuid DEFAULT NULL,p_severity text DEFAULT NULL,p_rule text DEFAULT NULL,
  p_status text DEFAULT 'open',p_from timestamptz DEFAULT NULL,p_to timestamptz DEFAULT NULL,p_limit integer DEFAULT 50,p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE kind text; result jsonb; total integer; counts jsonb; last_run jsonb;
BEGIN
  kind:=public.tec_security_require('read_flags');
  IF p_severity IS NOT NULL AND p_severity NOT IN ('critical','high','medium','informational') OR p_status NOT IN ('all','open','in_review','awaiting_owner_review','resolved','dismissed')
    OR p_limit NOT BETWEEN 1 AND 100 OR p_offset NOT BETWEEN 0 AND 10000 OR p_from IS NOT NULL AND p_to IS NOT NULL AND p_from>p_to THEN
    RAISE EXCEPTION 'Invalid security dashboard filters.' USING ERRCODE='22023'; END IF;
  WITH filtered AS MATERIALIZED (SELECT f.*,c.public_name FROM public.tec_security_flags f JOIN public.citizens c ON c.id=f.citizen_id
    WHERE (p_citizen IS NULL OR f.citizen_id=p_citizen) AND (p_severity IS NULL OR f.severity=p_severity)
      AND (p_rule IS NULL OR f.rule_key=p_rule) AND (p_status='all' OR f.status=p_status)
      AND (p_from IS NULL OR f.detected_at>=p_from) AND (p_to IS NULL OR f.detected_at<=p_to)),
    page AS (SELECT * FROM filtered ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,detected_at DESC,flag_id LIMIT p_limit OFFSET p_offset)
  SELECT (SELECT count(*)::integer FROM filtered),coalesce(jsonb_agg(to_jsonb(page) ORDER BY CASE page.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,page.detected_at DESC),'[]'::jsonb) INTO total,result FROM page;
  SELECT jsonb_build_object('open',count(*) FILTER(WHERE status='open'),'critical',count(*) FILTER(WHERE status='open' AND severity='critical'),
    'awaiting_owner_review',count(*) FILTER(WHERE status='awaiting_owner_review'),'resolved',count(*) FILTER(WHERE status='resolved')) INTO counts FROM public.tec_security_flags;
  SELECT to_jsonb(s) INTO last_run FROM public.tec_security_scan_runs s WHERE status='completed' ORDER BY finished_at DESC LIMIT 1;
  PERFORM public.tec_security_audit(kind,'security_dashboard',p_citizen,NULL,jsonb_build_object('severity',p_severity,'rule',p_rule,'status',p_status,'limit',p_limit,'offset',p_offset));
  RETURN jsonb_build_object('items',coalesce(result,'[]'::jsonb),'total',coalesce(total,0),'counts',counts,'last_completed_scan',last_run,'actor_kind',kind,'limit',p_limit,'offset',p_offset);
END; $$;

CREATE FUNCTION public.tec_security_scan_history(p_limit integer DEFAULT 20,p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE kind text; result jsonb; total integer;
BEGIN
  kind:=public.tec_security_require('read_flags');
  IF p_limit NOT BETWEEN 1 AND 100 OR p_offset NOT BETWEEN 0 AND 10000 THEN RAISE EXCEPTION 'Invalid scan history page.' USING ERRCODE='22023'; END IF;
  SELECT count(*)::integer INTO total FROM public.tec_security_scan_runs;
  SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.started_at DESC,x.scan_id),'[]'::jsonb) INTO result FROM
    (SELECT scan_id,requested_kind,scan_mode,subject_citizen_id,status,started_at,finished_at,scanned_citizens,flags_created,flags_updated,coverage,failure
     FROM public.tec_security_scan_runs ORDER BY started_at DESC,scan_id DESC LIMIT p_limit OFFSET p_offset) x;
  PERFORM public.tec_security_audit(kind,'security_scan_history',NULL,NULL,jsonb_build_object('limit',p_limit,'offset',p_offset));
  RETURN jsonb_build_object('items',coalesce(result,'[]'::jsonb),'total',total,'limit',p_limit,'offset',p_offset);
END; $$;

CREATE FUNCTION public.tec_security_flag_inspect(p_flag uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE kind text; result jsonb;
BEGIN
  kind:=public.tec_security_require('read_evidence');
  SELECT to_jsonb(f)||jsonb_build_object('public_name',c.public_name,'handle',h.handle,'history',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.history_id) FROM public.tec_security_flag_history x WHERE x.flag_id=f.flag_id),'[]'::jsonb),
    'cases',coalesce((SELECT jsonb_agg(jsonb_build_object('case_id',i.case_id,'status',i.status,'modified_at',i.modified_at) ORDER BY i.modified_at DESC)
      FROM public.tec_investigation_case_flags cf JOIN public.tec_investigation_cases i ON i.case_id=cf.case_id WHERE cf.flag_id=f.flag_id),'[]'::jsonb))
    INTO result FROM public.tec_security_flags f JOIN public.citizens c ON c.id=f.citizen_id LEFT JOIN public.citizen_social_handles h ON h.citizen_id=c.id WHERE f.flag_id=p_flag;
  IF result IS NULL THEN RAISE EXCEPTION 'Security flag not found.' USING ERRCODE='P0002'; END IF;
  PERFORM public.tec_security_audit(kind,'security_flag_inspect',(result->>'citizen_id')::uuid,p_flag::text);
  RETURN result;
END; $$;

CREATE FUNCTION public.tec_security_flag_evidence(p_flag uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE kind text; f public.tec_security_flags; result jsonb;
BEGIN
  kind:=public.tec_security_require('read_evidence');
  SELECT * INTO f FROM public.tec_security_flags WHERE flag_id=p_flag;
  IF NOT FOUND THEN RAISE EXCEPTION 'Security flag not found.' USING ERRCODE='P0002'; END IF;
  WITH refs AS (
    SELECT 'financial_transaction'::text source,e.id::text reference,to_jsonb(e) record FROM public.tec_financial_balance_events e
      WHERE e.id::text=coalesce(f.evidence->>'transaction_id',f.evidence->>'wallet_event_id') AND e.citizen_id=f.citizen_id
    UNION ALL SELECT 'casino_settlement',l.id::text,to_jsonb(l) FROM public.lucky7_transaction_history l
      WHERE l.id::text IN (coalesce(f.evidence->>'settlement_id',''),coalesce(f.evidence->>'casino_id','')) AND l.citizen_id=f.citizen_id
    UNION ALL SELECT 'stock_trade',s.id::text,to_jsonb(s) FROM public.stock_market_trades s
      WHERE s.id::text IN (coalesce(f.evidence->>'trade_id',''),coalesce(f.evidence->>'settlement_id','')) AND s.citizen_id=f.citizen_id
    UNION ALL SELECT 'imap_reward',r.id::text,to_jsonb(r) FROM public.imap_reward_ledger r
      WHERE r.id::text IN (coalesce(f.evidence->>'reward_id',''),coalesce(f.evidence->>'duplicate_reward_id','')) AND r.citizen_id=f.citizen_id
    UNION ALL SELECT 'moneytree_reward',m.id::text,to_jsonb(m) FROM public.moneytree_reward_ledger m
      WHERE m.id::text=coalesce(f.evidence->>'reward_id','') AND m.citizen_id=f.citizen_id
    UNION ALL SELECT 'moneytree_submission',c.id::text,to_jsonb(c) FROM public.moneytree_contributions c
      WHERE c.id::text=ANY(ARRAY(SELECT jsonb_array_elements_text(coalesce(f.evidence->'submission_ids','[]'::jsonb)))) AND c.citizen_id=f.citizen_id
    UNION ALL SELECT 'imap_gift',g.id::text,to_jsonb(g) FROM public.imap_social_gifts g
      WHERE g.id::text=ANY(ARRAY(SELECT jsonb_array_elements_text(coalesce(f.evidence->'gift_ids','[]'::jsonb))))
        AND (g.giver_citizen_id=f.citizen_id OR g.recipient_citizen_id=f.citizen_id)
    UNION ALL SELECT 'world_activity',a.id::text,to_jsonb(a) FROM public.world_activity a
      WHERE a.id::text=coalesce(f.evidence->>'activity_id','') AND (a.actor_id=f.citizen_id OR a.subject_id=f.citizen_id)
  ) SELECT coalesce(jsonb_agg(jsonb_build_object('source',source,'reference',reference,'record',record)),'[]'::jsonb) INTO result FROM refs;
  PERFORM public.tec_security_audit(kind,'security_flag_evidence',f.citizen_id,p_flag::text);
  RETURN jsonb_build_object('flag_id',p_flag,'evidence',f.evidence,'sources',coalesce(result,'[]'::jsonb));
END; $$;

CREATE FUNCTION public.tec_security_flag_review(p_flag uuid,p_status text,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE owner_id uuid; old public.tec_security_flags; kind text;
BEGIN
  kind:=public.tec_security_require('read_flags');
  IF p_status NOT IN ('in_review','awaiting_owner_review','resolved','dismissed') OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 5 AND 1000 THEN RAISE EXCEPTION 'Invalid review status or reason.' USING ERRCODE='22023'; END IF;
  IF kind<>'owner' AND p_status IN ('resolved','dismissed') THEN RAISE EXCEPTION 'Only the owner can resolve or dismiss a security flag.' USING ERRCODE='42501'; END IF;
  IF kind='owner' THEN owner_id:=public.tec_authorized_owner(); END IF;
  SELECT * INTO old FROM public.tec_security_flags WHERE flag_id=p_flag FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Security flag not found.' USING ERRCODE='P0002'; END IF;
  UPDATE public.tec_security_flags SET status=p_status,reviewed_by=auth.uid(),reviewed_at=clock_timestamp() WHERE flag_id=p_flag;
  INSERT INTO public.tec_security_flag_history(flag_id,actor_auth_user_id,operation,previous_status,new_status,reason)
  VALUES(p_flag,auth.uid(),'status_changed',old.status,p_status,btrim(p_reason));
  PERFORM public.tec_security_audit(kind,'security_flag_review',old.citizen_id,p_flag::text,jsonb_build_object('from',old.status,'to',p_status,'reason',p_reason));
  RETURN jsonb_build_object('flag_id',p_flag,'status',p_status);
END; $$;

CREATE FUNCTION public.tec_security_case_search(p_status text DEFAULT 'all',p_citizen uuid DEFAULT NULL,p_limit integer DEFAULT 50,p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE kind text; result jsonb; total integer;
BEGIN
  kind:=public.tec_security_require('read_flags');
  IF p_status NOT IN ('all','open','investigating','awaiting_owner_review','resolved','dismissed') OR p_limit NOT BETWEEN 1 AND 100 OR p_offset NOT BETWEEN 0 AND 10000 THEN RAISE EXCEPTION 'Invalid case filters.' USING ERRCODE='22023'; END IF;
  WITH filtered AS MATERIALIZED (SELECT i.*,c.public_name FROM public.tec_investigation_cases i JOIN public.citizens c ON c.id=i.subject_citizen_id
    WHERE (p_status='all' OR i.status=p_status) AND (p_citizen IS NULL OR i.subject_citizen_id=p_citizen)), page AS
    (SELECT * FROM filtered ORDER BY modified_at DESC,case_id LIMIT p_limit OFFSET p_offset)
  SELECT (SELECT count(*)::integer FROM filtered),coalesce(jsonb_agg(to_jsonb(page) ORDER BY page.modified_at DESC,page.case_id),'[]'::jsonb) INTO total,result FROM page;
  PERFORM public.tec_security_audit(kind,'investigation_case_search',p_citizen,NULL,jsonb_build_object('status',p_status,'limit',p_limit,'offset',p_offset));
  RETURN jsonb_build_object('items',coalesce(result,'[]'::jsonb),'total',coalesce(total,0),'limit',p_limit,'offset',p_offset);
END; $$;

CREATE FUNCTION public.tec_security_case_create(p_citizen uuid,p_flag uuid,p_related uuid[],p_evidence_refs jsonb,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE kind text; case_id uuid; clean_related uuid[]:=coalesce(p_related,ARRAY[]::uuid[]);
BEGIN
  kind:=public.tec_security_require('draft_cases');
  IF p_citizen IS NULL OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 5 AND 2000 OR jsonb_typeof(coalesce(p_evidence_refs,'[]'::jsonb))<>'array' OR jsonb_array_length(coalesce(p_evidence_refs,'[]'::jsonb))>100 THEN RAISE EXCEPTION 'Invalid investigation draft.' USING ERRCODE='22023'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.citizens WHERE id=p_citizen) THEN RAISE EXCEPTION 'Citizen not found.' USING ERRCODE='P0002'; END IF;
  IF p_flag IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.tec_security_flags WHERE flag_id=p_flag AND citizen_id=p_citizen) THEN RAISE EXCEPTION 'Flag does not belong to this subject.' USING ERRCODE='22023'; END IF;
  IF cardinality(clean_related)>50 OR EXISTS(SELECT 1 FROM unnest(clean_related) x WHERE NOT EXISTS(SELECT 1 FROM public.citizens c WHERE c.id=x)) THEN RAISE EXCEPTION 'Invalid related citizens.' USING ERRCODE='22023'; END IF;
  INSERT INTO public.tec_investigation_cases(subject_citizen_id,related_citizens,created_by,modified_by) VALUES(p_citizen,clean_related,auth.uid(),auth.uid()) RETURNING tec_investigation_cases.case_id INTO case_id;
  IF p_flag IS NOT NULL THEN INSERT INTO public.tec_investigation_case_flags VALUES(case_id,p_flag); END IF;
  INSERT INTO public.tec_investigation_case_history(case_id,actor_auth_user_id,actor_kind,event_type,content,evidence_refs,reason)
    VALUES(case_id,auth.uid(),kind,'created',btrim(p_reason),coalesce(p_evidence_refs,'[]'::jsonb),btrim(p_reason));
  PERFORM public.tec_security_audit(kind,'investigation_case_create',p_citizen,case_id::text,jsonb_build_object('flag_id',p_flag));
  RETURN jsonb_build_object('case_id',case_id,'subject_citizen_id',p_citizen,'status','open');
END; $$;

CREATE FUNCTION public.tec_security_case_detail(p_case uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE kind text; result jsonb;
BEGIN
  kind:=public.tec_security_require('read_evidence');
  SELECT to_jsonb(i)||jsonb_build_object('public_name',c.public_name,'history',coalesce((SELECT jsonb_agg(to_jsonb(h) ORDER BY h.history_id) FROM public.tec_investigation_case_history h WHERE h.case_id=i.case_id),'[]'::jsonb),
    'flags',coalesce((SELECT jsonb_agg(jsonb_build_object('flag_id',f.flag_id,'rule_key',f.rule_key,'severity',f.severity,'status',f.status,'explanation',f.explanation) ORDER BY f.detected_at DESC)
      FROM public.tec_investigation_case_flags x JOIN public.tec_security_flags f ON f.flag_id=x.flag_id WHERE x.case_id=i.case_id),'[]'::jsonb)) INTO result
    FROM public.tec_investigation_cases i JOIN public.citizens c ON c.id=i.subject_citizen_id WHERE i.case_id=p_case;
  IF result IS NULL THEN RAISE EXCEPTION 'Investigation not found.' USING ERRCODE='P0002'; END IF;
  PERFORM public.tec_security_audit(kind,'investigation_case_detail',(result->>'subject_citizen_id')::uuid,p_case::text);
  RETURN result;
END; $$;

CREATE FUNCTION public.tec_security_case_append(p_case uuid,p_event_type text,p_content text,p_evidence_refs jsonb DEFAULT '[]'::jsonb,p_new_status text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE kind text; i public.tec_investigation_cases; event_name text; reason text; previous text;
BEGIN
  kind:=public.tec_security_require(CASE WHEN p_event_type='recommendation' OR p_new_status='awaiting_owner_review' THEN 'append_findings' ELSE 'append_findings' END);
  IF p_event_type NOT IN ('note','finding','recommendation','evidence_linked','status_changed') OR length(btrim(coalesce(p_content,''))) NOT BETWEEN 1 AND 5000
    OR jsonb_typeof(coalesce(p_evidence_refs,'[]'::jsonb))<>'array' OR jsonb_array_length(coalesce(p_evidence_refs,'[]'::jsonb))>100 THEN RAISE EXCEPTION 'Invalid case history entry.' USING ERRCODE='22023'; END IF;
  SELECT * INTO i FROM public.tec_investigation_cases WHERE case_id=p_case FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Investigation not found.' USING ERRCODE='P0002'; END IF;
  previous:=i.status;
  IF p_new_status IS NOT NULL THEN
    IF p_new_status NOT IN ('open','investigating','awaiting_owner_review','resolved','dismissed') THEN RAISE EXCEPTION 'Invalid investigation status.' USING ERRCODE='22023'; END IF;
    IF kind<>'owner' AND p_new_status NOT IN ('investigating','awaiting_owner_review') THEN RAISE EXCEPTION 'Only the owner can resolve or dismiss a case.' USING ERRCODE='42501'; END IF;
    IF p_new_status IN ('resolved','dismissed') AND length(btrim(coalesce(p_content,'')))<5 THEN RAISE EXCEPTION 'Resolution requires a reason.' USING ERRCODE='22023'; END IF;
  END IF;
  UPDATE public.tec_investigation_cases SET
    status=coalesce(p_new_status,status),
    findings=CASE WHEN p_event_type='finding' THEN concat_ws(E'\n\n',findings,btrim(p_content)) ELSE findings END,
    recommendation=CASE WHEN p_event_type='recommendation' THEN btrim(p_content) ELSE recommendation END,
    modified_by=auth.uid(),modified_at=clock_timestamp(),resolved_at=CASE WHEN p_new_status IN ('resolved','dismissed') THEN clock_timestamp() WHEN p_new_status IS NOT NULL THEN NULL ELSE resolved_at END
    WHERE case_id=p_case RETURNING * INTO i;
  event_name:=CASE WHEN p_new_status IS NOT NULL THEN 'status_changed' ELSE p_event_type END;
  INSERT INTO public.tec_investigation_case_history(case_id,actor_auth_user_id,actor_kind,event_type,content,previous_status,new_status,evidence_refs,reason)
    VALUES(p_case,auth.uid(),kind,event_name,btrim(p_content),CASE WHEN p_new_status IS NOT NULL THEN previous END,p_new_status,coalesce(p_evidence_refs,'[]'::jsonb),CASE WHEN p_new_status IN ('resolved','dismissed') THEN btrim(p_content) END);
  PERFORM public.tec_security_audit(kind,'investigation_case_'||event_name,i.subject_citizen_id,p_case::text,jsonb_build_object('status',i.status));
  RETURN jsonb_build_object('case_id',p_case,'status',i.status,'modified_at',i.modified_at);
END; $$;

CREATE FUNCTION public.tec_security_scheduled_setup(p_enabled boolean,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE owner_id uuid; job_id bigint;
BEGIN
  owner_id:=public.tec_authorized_owner();
  IF length(btrim(coalesce(p_reason,''))) NOT BETWEEN 5 AND 500 THEN RAISE EXCEPTION 'A reason is required.' USING ERRCODE='22023'; END IF;
  IF to_regprocedure('cron.schedule(text,text,text)') IS NULL THEN RAISE EXCEPTION 'pg_cron is not available in this environment.' USING ERRCODE='0A000'; END IF;
  IF p_enabled THEN job_id:=cron.schedule('tec-security-incremental','*/15 * * * *','SELECT public.tec_security_scheduled_scan(250)');
  ELSE PERFORM cron.unschedule('tec-security-incremental'); END IF;
  PERFORM public.tec_security_audit('owner','security_schedule_setup',NULL,NULL,jsonb_build_object('enabled',p_enabled,'reason',p_reason));
  RETURN jsonb_build_object('enabled',p_enabled,'job_id',job_id,'note','Explicit opt-in; this migration did not schedule a job.');
END; $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'tec_security_delegate(uuid,text[],timestamp with time zone,text)','tec_security_revoke_delegate(uuid,text)',
    'tec_security_rule_config_set(text,boolean,jsonb,integer,text)','tec_security_scan(uuid,integer)',
    'tec_security_dashboard(uuid,text,text,text,timestamp with time zone,timestamp with time zone,integer,integer)',
    'tec_security_scan_history(integer,integer)','tec_security_flag_inspect(uuid)','tec_security_flag_evidence(uuid)',
    'tec_security_flag_review(uuid,text,text)','tec_security_case_search(text,uuid,integer,integer)',
    'tec_security_case_create(uuid,uuid,uuid[],jsonb,text)','tec_security_case_detail(uuid)',
    'tec_security_case_append(uuid,text,text,jsonb,text)','tec_security_scheduled_setup(boolean,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO postgres',f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC,anon,service_role',f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated',f);
  END LOOP;
END $$;
ALTER FUNCTION public.tec_security_scan_execute(uuid,integer,text) OWNER TO postgres;
ALTER FUNCTION public.tec_security_scan_subject(uuid,uuid,text,jsonb) OWNER TO postgres;
ALTER FUNCTION public.tec_security_scheduled_scan(integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.tec_security_scan_execute(uuid,integer,text),public.tec_security_scan_subject(uuid,uuid,text,jsonb),
  public.tec_security_scheduled_scan(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.tec_security_scan_execute(uuid,integer,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.tec_security_scheduled_scan(integer) TO service_role;
COMMIT;
