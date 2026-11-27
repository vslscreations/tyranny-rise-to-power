BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid='public.imap_encounter_categories'::regclass
       AND conname='imap_encounter_categories_phase5'
  ) THEN
    RAISE EXCEPTION 'Apply the Phase 5 category gate migration before this migration.';
  END IF;
  IF to_regclass('public.imap_reward_settings') IS NULL OR
     to_regclass('public.imap_reward_admin_audit') IS NULL OR
     to_regprocedure('public.imap_admin_set_payouts(boolean,text,text,uuid)') IS NULL THEN
    RAISE EXCEPTION 'The audited service-role payout administration mechanism is required.';
  END IF;
END;
$$;

CREATE TABLE public.imap_category_admin_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id uuid NOT NULL UNIQUE,
  category text NOT NULL CHECK (category IN ('financial', 'crime')),
  previous_enabled boolean NOT NULL,
  enabled boolean NOT NULL,
  actor text NOT NULL CHECK (length(btrim(actor)) BETWEEN 3 AND 200),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 5 AND 500),
  result text NOT NULL CHECK (result IN ('updated', 'unchanged')),
  db_role text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.imap_category_admin_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.imap_category_admin_audit FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.imap_category_admin_audit_id_seq FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.imap_category_admin_audit TO service_role;

CREATE FUNCTION public.imap_category_admin_audit_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'Category activation audit is immutable.' USING ERRCODE = '42501';
END;
$$;
ALTER FUNCTION public.imap_category_admin_audit_immutable() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.imap_category_admin_audit_immutable() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER imap_category_admin_audit_no_update_delete
  BEFORE UPDATE OR DELETE ON public.imap_category_admin_audit
  FOR EACH ROW EXECUTE FUNCTION public.imap_category_admin_audit_immutable();
CREATE TRIGGER imap_category_admin_audit_no_truncate
  BEFORE TRUNCATE ON public.imap_category_admin_audit
  FOR EACH STATEMENT EXECUTE FUNCTION public.imap_category_admin_audit_immutable();

CREATE TRIGGER imap_reward_admin_audit_no_update_delete
  BEFORE UPDATE OR DELETE ON public.imap_reward_admin_audit
  FOR EACH ROW EXECUTE FUNCTION public.imap_category_admin_audit_immutable();
CREATE TRIGGER imap_reward_admin_audit_no_truncate
  BEFORE TRUNCATE ON public.imap_reward_admin_audit
  FOR EACH STATEMENT EXECUTE FUNCTION public.imap_category_admin_audit_immutable();

CREATE OR REPLACE FUNCTION public.imap_admin_set_payouts(
  p_enabled boolean, p_actor text, p_reason text, p_request_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE prior public.imap_reward_admin_audit; previous boolean; clean_actor text := btrim(coalesce(p_actor, ''));
  clean_reason text := btrim(coalesce(p_reason, ''));
BEGIN
  IF p_enabled IS NULL OR p_request_id IS NULL OR length(clean_actor) NOT BETWEEN 3 AND 200
     OR length(clean_reason) NOT BETWEEN 5 AND 500 THEN
    RAISE EXCEPTION 'Enabled flag, request id, actor and a 5-500 character reason are required.' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_request_id::text, 14001));
  SELECT * INTO prior FROM public.imap_reward_admin_audit WHERE request_id = p_request_id;
  IF prior.id IS NOT NULL THEN
    IF prior.payouts_enabled IS DISTINCT FROM p_enabled OR prior.actor IS DISTINCT FROM clean_actor OR prior.reason IS DISTINCT FROM clean_reason THEN
      RAISE EXCEPTION 'Request id was already used for a different payout action.' USING ERRCODE = '22023';
    END IF;
    RETURN jsonb_build_object('result', 'replayed', 'audit_id', prior.id, 'payouts_enabled', prior.payouts_enabled,
      'previous', prior.previous_enabled, 'replayed', true);
  END IF;
  SELECT payouts_enabled INTO previous FROM public.imap_reward_settings WHERE singleton FOR UPDATE;
  UPDATE public.imap_reward_settings SET payouts_enabled = p_enabled, updated_at = now() WHERE singleton;
  INSERT INTO public.imap_reward_admin_audit (request_id, payouts_enabled, previous_enabled, actor, reason, db_role)
  VALUES (p_request_id, p_enabled, previous, clean_actor, clean_reason,
          coalesce(nullif(current_setting('role', true), 'none'), session_user))
  RETURNING * INTO prior;
  RETURN jsonb_build_object('result', CASE WHEN previous IS DISTINCT FROM p_enabled THEN 'updated' ELSE 'unchanged' END,
    'audit_id', prior.id, 'payouts_enabled', p_enabled, 'previous', previous, 'replayed', false);
END;
$$;
ALTER FUNCTION public.imap_admin_set_payouts(boolean,text,text,uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.imap_admin_set_payouts(boolean,text,text,uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.imap_admin_set_payouts(boolean,text,text,uuid) TO service_role;

CREATE FUNCTION public.imap_admin_set_restricted_category(
  p_category text, p_enabled boolean, p_actor text, p_reason text, p_request_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  prior public.imap_category_admin_audit;
  category_row public.imap_encounter_categories;
  clean_actor text := btrim(coalesce(p_actor, ''));
  clean_reason text := btrim(coalesce(p_reason, ''));
  audit_id bigint;
BEGIN
  IF p_category IS NULL OR p_category NOT IN ('financial', 'crime') THEN
    RAISE EXCEPTION 'Only the financial and crime categories can be changed through this control.' USING ERRCODE = '22023';
  END IF;
  IF p_enabled IS NULL OR p_request_id IS NULL OR length(clean_actor) NOT BETWEEN 3 AND 200
     OR length(clean_reason) NOT BETWEEN 5 AND 500 THEN
    RAISE EXCEPTION 'Enabled flag, request id, actor and a 5-500 character reason are required.' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_request_id::text, 14014));
  SELECT * INTO prior FROM public.imap_category_admin_audit WHERE request_id=p_request_id;
  IF prior.id IS NOT NULL THEN
    IF prior.actor IS DISTINCT FROM clean_actor OR prior.category<>p_category OR prior.enabled<>p_enabled OR prior.reason<>clean_reason THEN
      RAISE EXCEPTION 'Request id was already used for a different category action.' USING ERRCODE = '22023';
    END IF;
    RETURN jsonb_build_object('result','replayed','audit_id',prior.id,'category',prior.category,
      'enabled',prior.enabled,'previous',prior.previous_enabled,'replayed',true);
  END IF;

  SELECT * INTO category_row FROM public.imap_encounter_categories WHERE key=p_category FOR UPDATE;
  IF category_row.key IS NULL THEN RAISE EXCEPTION 'Restricted category is unavailable.' USING ERRCODE = 'P0002'; END IF;

  IF category_row.enabled IS DISTINCT FROM p_enabled THEN
    UPDATE public.imap_encounter_categories
       SET enabled=p_enabled,
           disabled_reason=CASE WHEN p_enabled THEN NULL ELSE clean_reason END,
           updated_at=now()
     WHERE key=p_category;
  END IF;

  INSERT INTO public.imap_category_admin_audit
    (request_id,category,previous_enabled,enabled,actor,reason,result,db_role)
  VALUES (p_request_id,p_category,category_row.enabled,p_enabled,clean_actor,clean_reason,
      CASE WHEN category_row.enabled IS DISTINCT FROM p_enabled THEN 'updated' ELSE 'unchanged' END,
      coalesce(nullif(current_setting('role',true),'none'),session_user))
  RETURNING id INTO audit_id;

  RETURN jsonb_build_object('result',CASE WHEN category_row.enabled IS DISTINCT FROM p_enabled THEN 'updated' ELSE 'unchanged' END,
    'audit_id',audit_id,'category',p_category,'enabled',p_enabled,'previous',category_row.enabled,'replayed',false);
END;
$$;
ALTER FUNCTION public.imap_admin_set_restricted_category(text,boolean,text,text,uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.imap_admin_set_restricted_category(text,boolean,text,text,uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.imap_admin_set_restricted_category(text,boolean,text,text,uuid) TO service_role;

COMMIT;