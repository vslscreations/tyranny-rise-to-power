BEGIN;

-- Make the first restricted outflow and enforcement decision linearisable even
-- before a citizen has a tec_enforcement_state row. An outflow holds this row
-- lock until commit; an overlapping owner restriction takes the same lock.
CREATE OR REPLACE FUNCTION public.tec_enforcement_guard_outflow() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor_citizen uuid; restriction public.tec_enforcement_state;
BEGIN
  IF NEW.balance>=OLD.balance OR current_user<>'postgres' OR current_setting('app.owner_balance_adjustment',true)='on' THEN RETURN NEW; END IF;
  SELECT c.id INTO actor_citizen FROM public.citizens c WHERE c.auth_user_id=auth.uid();
  IF actor_citizen IS NULL OR actor_citizen<>NEW.citizen_id THEN RETURN NEW; END IF;
  IF current_setting('app.tec_pending_settlement_authorized',true)='on' THEN RETURN NEW; END IF;
  INSERT INTO public.tec_enforcement_state(citizen_id) VALUES(NEW.citizen_id) ON CONFLICT(citizen_id) DO NOTHING;
  SELECT * INTO restriction FROM public.tec_enforcement_state s WHERE s.citizen_id=NEW.citizen_id FOR UPDATE;
  IF restriction.financial_restricted_since IS NOT NULL
     AND (restriction.financial_restricted_until IS NULL OR restriction.financial_restricted_until>clock_timestamp()) THEN
    RAISE EXCEPTION 'New outgoing financial activity is temporarily restricted.' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END; $$;
ALTER FUNCTION public.tec_enforcement_guard_outflow() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.tec_enforcement_guard_outflow() FROM PUBLIC,anon,authenticated,service_role;

COMMIT;
