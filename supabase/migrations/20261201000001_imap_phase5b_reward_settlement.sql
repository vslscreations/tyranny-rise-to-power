-- =====================================================================
-- iMap Phase 5B — server-authoritative reward settlement (forward-only).
-- Requires: 0047 (walking), 0051 (encounters), the leveling system (0044–0046, or
-- 20261201000000 on TEST). Compatible with Phase 4 (0053–0055): replaces none of its
-- functions; settlement is attached with triggers so the canonical resolve / MoneyTree
-- paths stay exactly as Phase 4 wrote them.
--
-- Approved economics (owner decisions P5.1–P5.13, 2026-11-25):
--   Encounter tiers  Common $3 / 1 XP · Moderate $6 / 2 XP · High $15 / 3 XP · Exceptional $50 / 5 XP
--   Lap completion   $20 + 5 XP per completed lap (max 2 per day, enforced by the walking engine)
--   Trivia           correct answer pays its difficulty tier; incorrect = no reward, no penalty
--   MoneyTree        no iMap bonus; paid only by the canonical moderated $10 + 5 XP process
--   No daily cash cap (the 80-step daily walking limit remains the volume limit).
--
-- Safety properties:
--   * PAYOUTS ARE DISABLED BY DEFAULT (imap_reward_settings.payouts_enabled = false).
--   * Every encounter's settlement is fixed when it is created and can never change. Encounters
--     created while payouts are off — including every Phase 3 encounter — are
--     'simulated_never_payable' forever. Nothing is backfilled or paid retroactively.
--   * Rewards are decided entirely on the server from the pinned content version, the chosen
--     key and the locked tier table; the browser never supplies amounts.
--   * Settlement runs inside the resolving UPDATE (same transaction): resolve, ledger, balance,
--     XP and level-up cash commit together or not at all.
--   * Duplicate protection in three layers: the encounter row lock + resolve request id,
--     a unique reward ledger (one row per encounter / per lap), and the XP ledger's unique
--     (citizen, activity, event) key.
--   * Emergency stop: setting payouts_enabled = false stops all new payouts immediately
--     (open payable encounters then settle as 'withheld', never paid later).
-- Not implemented (owner decisions pending; see IMAP_PHASE5A_REWARD_ARCHITECTURE.md §11):
--   moral/crime/financial losses, investments, negative-outcome XP.
-- =====================================================================
BEGIN;

-- ---------------------------------------------------------------------
-- 1. Configuration. Approved values are locked by CHECKs until the Phase 10 admin tools.
-- ---------------------------------------------------------------------
CREATE TABLE public.imap_reward_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  payouts_enabled boolean NOT NULL DEFAULT false,
  config_version integer NOT NULL DEFAULT 1 CHECK (config_version = 1),
  lap_cash numeric(12,2) NOT NULL DEFAULT 20.00 CHECK (lap_cash = 20.00),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.imap_reward_settings DEFAULT VALUES;

CREATE TABLE public.imap_reward_tiers (
  tier text PRIMARY KEY,
  cash numeric(12,2) NOT NULL,
  xp_activity_key text NOT NULL UNIQUE,
  CONSTRAINT imap_reward_tiers_approved CHECK ((tier, cash, xp_activity_key) IN (
    ('common',      3.00, 'imap_encounter_common'),
    ('moderate',    6.00, 'imap_encounter_moderate'),
    ('high',       15.00, 'imap_encounter_high'),
    ('exceptional',50.00, 'imap_encounter_exceptional')))
);
INSERT INTO public.imap_reward_tiers (tier, cash, xp_activity_key) VALUES
  ('common', 3.00, 'imap_encounter_common'), ('moderate', 6.00, 'imap_encounter_moderate'),
  ('high', 15.00, 'imap_encounter_high'), ('exceptional', 50.00, 'imap_encounter_exceptional');

-- XP amounts live in the existing XP rule table (one source of truth for XP).
-- These keys are awarded only by the settlement functions below.
INSERT INTO public.xp_activity_rules (activity_key, xp_amount, enabled) VALUES
  ('imap_encounter_common', 1, true), ('imap_encounter_moderate', 2, true),
  ('imap_encounter_high', 3, true), ('imap_encounter_exceptional', 5, true), ('imap_lap', 5, true)
ON CONFLICT (activity_key) DO NOTHING;

-- Audit of every payout switch change (emergency stop / activation). Kept permanently.
CREATE TABLE public.imap_reward_admin_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id uuid NOT NULL UNIQUE,
  payouts_enabled boolean NOT NULL,
  previous_enabled boolean NOT NULL,
  actor text NOT NULL CHECK (length(btrim(actor)) BETWEEN 3 AND 200),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 5 AND 500),
  db_role text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- 2. Reward tier of each published content version. Server-only reference data, loaded
--    from the private content repository; the approved content itself is not modified.
--    trivia: one row per version with choice_key '*' = the tier paid for the correct answer
--            (so the table never identifies which choice is correct).
--    choice: one row per choice key ('none' = no reward).
--    Rows are insert-only and validated against the sealed version.
-- ---------------------------------------------------------------------
CREATE TABLE public.imap_encounter_reward_tiers (
  definition_id uuid NOT NULL,
  version integer NOT NULL,
  choice_key text NOT NULL,
  tier text NOT NULL CHECK (tier IN ('none', 'common', 'moderate', 'high', 'exceptional')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (definition_id, version, choice_key),
  FOREIGN KEY (definition_id, version) REFERENCES public.imap_encounter_versions(definition_id, version) ON DELETE RESTRICT
);

CREATE FUNCTION public.imap_encounter_reward_tiers_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE k text;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Reward tiers of a content version are permanent.' USING ERRCODE = '42501';
  END IF;
  SELECT v.kind INTO k FROM public.imap_encounter_versions v
   WHERE v.definition_id = NEW.definition_id AND v.version = NEW.version;
  IF k = 'trivia' THEN
    IF NEW.choice_key <> '*' THEN
      RAISE EXCEPTION 'Trivia tiers are stored per version (choice key "*").' USING ERRCODE = '23514';
    END IF;
  ELSIF k = 'choice' THEN
    IF NOT EXISTS (SELECT 1 FROM public.imap_encounter_choices c WHERE c.definition_id = NEW.definition_id
                    AND c.version = NEW.version AND c.choice_key = NEW.choice_key) THEN
      RAISE EXCEPTION 'Unknown choice % for this version.', NEW.choice_key USING ERRCODE = '23503';
    END IF;
  ELSE
    RAISE EXCEPTION 'Rewards are not configured for % content.', coalesce(k, 'unknown') USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER imap_encounter_reward_tiers_guard BEFORE INSERT OR UPDATE OR DELETE ON public.imap_encounter_reward_tiers
  FOR EACH ROW EXECUTE FUNCTION public.imap_encounter_reward_tiers_guard();

-- ---------------------------------------------------------------------
-- 3. The reward ledger: one row per settled encounter and per paid lap. Insert-only.
-- ---------------------------------------------------------------------
CREATE TABLE public.imap_reward_ledger (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('encounter', 'lap')),
  citizen_id uuid NOT NULL REFERENCES public.citizens(id) ON DELETE CASCADE,
  encounter_id uuid,          -- no FK: encounters may be pruned after 400 days; the ledger is permanent
  category text,
  walk_day date NOT NULL,
  lap_number smallint CHECK (lap_number BETWEEN 1 AND 2),
  tier text CHECK (tier IN ('none', 'common', 'moderate', 'high', 'exceptional')),
  status text NOT NULL CHECK (status IN ('paid', 'no_reward', 'withheld')),
  reason text CHECK (reason IN ('incorrect', 'no_reward_tier', 'payouts_disabled', 'tier_unmapped')),
  cash numeric(12,2) NOT NULL DEFAULT 0 CHECK (cash >= 0),
  xp bigint NOT NULL DEFAULT 0 CHECK (xp >= 0),
  xp_event_id bigint,
  config_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT imap_reward_ledger_shape CHECK (
    (kind = 'encounter' AND encounter_id IS NOT NULL AND lap_number IS NULL AND category IN ('trivia', 'moral', 'rare'))
    OR (kind = 'lap' AND encounter_id IS NULL AND lap_number IS NOT NULL AND category IS NULL AND status = 'paid')),
  CONSTRAINT imap_reward_ledger_paid CHECK ((status = 'paid') = (reason IS NULL)),
  CONSTRAINT imap_reward_ledger_unpaid_zero CHECK (status = 'paid' OR (cash = 0 AND xp = 0 AND xp_event_id IS NULL))
);
CREATE UNIQUE INDEX imap_reward_ledger_one_per_encounter ON public.imap_reward_ledger (encounter_id) WHERE kind = 'encounter';
CREATE UNIQUE INDEX imap_reward_ledger_one_per_lap ON public.imap_reward_ledger (citizen_id, walk_day, lap_number) WHERE kind = 'lap';
CREATE INDEX imap_reward_ledger_citizen_day ON public.imap_reward_ledger (citizen_id, walk_day);

CREATE FUNCTION public.imap_reward_ledger_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Reward ledger entries are permanent.' USING ERRCODE = '42501';
  END IF;
  -- DELETE is allowed only as part of removing the citizen (ON DELETE CASCADE).
  IF EXISTS (SELECT 1 FROM public.citizens c WHERE c.id = OLD.citizen_id) THEN
    RAISE EXCEPTION 'Reward ledger entries are permanent.' USING ERRCODE = '42501';
  END IF;
  RETURN OLD;
END;
$$;
CREATE TRIGGER imap_reward_ledger_guard BEFORE UPDATE OR DELETE ON public.imap_reward_ledger
  FOR EACH ROW EXECUTE FUNCTION public.imap_reward_ledger_guard();

-- ---------------------------------------------------------------------
-- 4. Access: deny-all tables; service_role may read for support. No browser grants.
-- ---------------------------------------------------------------------
ALTER TABLE public.imap_reward_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imap_reward_tiers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imap_reward_admin_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imap_encounter_reward_tiers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imap_reward_ledger ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.imap_reward_settings, public.imap_reward_tiers, public.imap_reward_admin_audit,
  public.imap_encounter_reward_tiers, public.imap_reward_ledger FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.imap_reward_admin_audit_id_seq, public.imap_reward_ledger_id_seq
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.imap_reward_settings, public.imap_reward_tiers, public.imap_reward_admin_audit,
  public.imap_encounter_reward_tiers, public.imap_reward_ledger TO service_role;

-- ---------------------------------------------------------------------
-- 5. Balance guard: the 0045 body plus one scoped server flag for iMap rewards.
--    Only SECURITY DEFINER code owned by postgres can set it inside its own transaction.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.prevent_protected_citizen_changes() RETURNS trigger
LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME='citizens' THEN
    IF NEW.citizen_id IS DISTINCT FROM OLD.citizen_id THEN RAISE EXCEPTION 'Citizen ID cannot be changed.'; END IF;
    IF NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id THEN RAISE EXCEPTION 'Auth user link cannot be changed.'; END IF;
    IF NEW.registration_date IS DISTINCT FROM OLD.registration_date THEN RAISE EXCEPTION 'Registration date cannot be changed.'; END IF;
  END IF;
  IF TG_TABLE_NAME='citizen_private' THEN
    IF NEW.balance IS DISTINCT FROM OLD.balance AND NOT (
      current_user='postgres' AND (
        current_setting('app.moneytree_reward_credit',true)='on' OR
        current_setting('app.store_purchase_authorized',true)='on' OR
        current_setting('app.owner_balance_adjustment',true)='on' OR
        current_setting('app.level_reward_credit',true)='on' OR
        current_setting('app.imap_reward_credit',true)='on'
      )
    ) THEN RAISE EXCEPTION 'Balance cannot be changed by browser clients.'; END IF;
    IF NEW.profession IS DISTINCT FROM OLD.profession THEN RAISE EXCEPTION 'Profession cannot be changed by browser clients.'; END IF;
    IF NEW.social_class IS DISTINCT FROM OLD.social_class THEN RAISE EXCEPTION 'Social class cannot be changed by browser clients.'; END IF;
    IF NEW.education IS DISTINCT FROM OLD.education AND NOT (current_user='postgres' AND current_setting('app.store_purchase_authorized',true)='on') THEN
      RAISE EXCEPTION 'Education cannot be changed by browser clients.'; END IF;
    IF NEW.account_status IS DISTINCT FROM OLD.account_status THEN RAISE EXCEPTION 'Account status cannot be changed by browser clients.'; END IF;
    IF NEW.privileges IS DISTINCT FROM OLD.privileges THEN RAISE EXCEPTION 'Privileges cannot be changed by browser clients.'; END IF;
  END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.prevent_protected_citizen_changes() FROM PUBLIC,anon,authenticated,service_role;

-- ---------------------------------------------------------------------
-- 6. Shared credit helper (internal). Caller must already hold the citizen_private row lock.
--    Returns the XP actually awarded and its XP ledger id.
-- ---------------------------------------------------------------------
CREATE FUNCTION public.imap_reward_credit(p_citizen uuid, p_cash numeric, p_xp_activity text, p_event_key text,
  OUT awarded_xp bigint, OUT xp_event_id bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE previous_flag text; xp_result jsonb; recipient uuid;
BEGIN
  awarded_xp := 0; xp_event_id := NULL;
  IF p_cash > 0 THEN
    previous_flag := current_setting('app.imap_reward_credit', true);
    PERFORM set_config('app.imap_reward_credit', 'on', true);
    UPDATE public.citizen_private SET balance = balance + p_cash WHERE citizen_id = p_citizen;
    IF NOT FOUND THEN RAISE EXCEPTION 'Citizen account not found.' USING ERRCODE = 'P0002'; END IF;
    PERFORM set_config('app.imap_reward_credit', coalesce(previous_flag, 'off'), true);
  END IF;
  -- A disabled XP rule pauses XP without blocking the game action (same as activity XP).
  PERFORM 1 FROM public.xp_activity_rules WHERE activity_key = p_xp_activity AND enabled;
  IF FOUND THEN
    xp_result := public.award_citizen_xp(p_citizen, p_xp_activity, p_event_key);
    IF coalesce((xp_result ->> 'duplicate')::boolean, false) THEN
      RAISE EXCEPTION 'XP for % was already awarded.', p_event_key USING ERRCODE = '23505';
    END IF;
    awarded_xp := (xp_result ->> 'awarded_xp')::bigint;
    xp_event_id := (xp_result ->> 'event_id')::bigint;
  END IF;
  -- Other tabs/devices refresh the wallet (delivered only if this transaction commits).
  IF p_cash > 0 THEN
    SELECT c.auth_user_id INTO recipient FROM public.citizens c WHERE c.id = p_citizen;
    IF recipient IS NOT NULL THEN
      PERFORM realtime.send(jsonb_build_object('source', 'imap'), 'balance_changed', 'citizen-balance:' || recipient::text, true);
    END IF;
  END IF;
END;
$$;

-- ---------------------------------------------------------------------
-- 7. Settlement is fixed at creation and permanent.
-- ---------------------------------------------------------------------
ALTER TABLE public.imap_encounters DROP CONSTRAINT IF EXISTS imap_encounters_settlement_check;
ALTER TABLE public.imap_encounters ADD CONSTRAINT imap_encounters_settlement_check
  CHECK (settlement IN ('simulated_never_payable', 'payable_v1'));

CREATE FUNCTION public.imap_reward_assign_settlement() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE enabled boolean;
BEGIN
  SELECT payouts_enabled INTO enabled FROM public.imap_reward_settings WHERE singleton FOR SHARE;
  -- Any value supplied by the inserting code is ignored.
  IF coalesce(enabled, false) AND NEW.content_status = 'approved'
     AND NEW.category IN ('trivia', 'moral', 'rare', 'moneytree') THEN
    NEW.settlement := 'payable_v1';
    NEW.presentation := NEW.presentation || jsonb_build_object('simulated', false, 'payable', true);
  ELSE
    NEW.settlement := 'simulated_never_payable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER imap_reward_settlement_assign BEFORE INSERT ON public.imap_encounters
  FOR EACH ROW EXECUTE FUNCTION public.imap_reward_assign_settlement();

-- ---------------------------------------------------------------------
-- 8. Encounter settlement. Runs inside the UPDATE that resolves the encounter (any
--    resolving code path), so it is atomic with the resolution. Returns the outcome to store.
--    Lock order (matches imap_take_step / award_citizen_xp):
--    imap_walk_state → imap_encounters → citizen_private → citizen_xp.
-- ---------------------------------------------------------------------
CREATE FUNCTION public.imap_reward_settle_encounter(e public.imap_encounters) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  cfg public.imap_reward_settings;
  k text; correct boolean; t text; tier_row public.imap_reward_tiers;
  st text := 'paid'; rsn text; cash numeric(12,2) := 0; awarded bigint := 0; xp_eid bigint; entry public.imap_reward_ledger;
BEGIN
  IF e.settlement <> 'payable_v1' OR e.content_status <> 'approved' THEN
    RAISE EXCEPTION 'Simulated encounters can never be paid.' USING ERRCODE = '42501';
  END IF;
  IF e.category NOT IN ('trivia', 'moral', 'rare') THEN
    RAISE EXCEPTION 'iMap does not pay % encounters.', e.category USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.imap_reward_ledger l WHERE l.kind = 'encounter' AND l.encounter_id = e.id) THEN
    RAISE EXCEPTION 'Encounter % is already settled.', e.id USING ERRCODE = '23505';
  END IF;
  SELECT * INTO cfg FROM public.imap_reward_settings WHERE singleton FOR SHARE;

  SELECT v.kind INTO k FROM public.imap_encounter_versions v WHERE v.definition_id = e.definition_id AND v.version = e.version;
  IF k = 'trivia' THEN
    SELECT c.is_correct INTO correct FROM public.imap_encounter_choices c
     WHERE c.definition_id = e.definition_id AND c.version = e.version AND c.choice_key = e.choice_key;
    IF correct THEN
      SELECT r.tier INTO t FROM public.imap_encounter_reward_tiers r
       WHERE r.definition_id = e.definition_id AND r.version = e.version AND r.choice_key = '*';
    ELSE
      t := 'none'; st := 'no_reward'; rsn := 'incorrect';
    END IF;
  ELSE
    SELECT r.tier INTO t FROM public.imap_encounter_reward_tiers r
     WHERE r.definition_id = e.definition_id AND r.version = e.version AND r.choice_key = e.choice_key;
  END IF;

  IF rsn IS NOT NULL THEN
    NULL;
  ELSIF t IS NULL THEN
    st := 'withheld'; rsn := 'tier_unmapped';
  ELSIF NOT cfg.payouts_enabled THEN
    st := 'withheld'; rsn := 'payouts_disabled';
  ELSIF t = 'none' THEN
    st := 'no_reward'; rsn := 'no_reward_tier';
  END IF;

  IF st = 'paid' THEN
    SELECT * INTO tier_row FROM public.imap_reward_tiers WHERE tier = t;
    cash := tier_row.cash;
    PERFORM 1 FROM public.citizen_private WHERE citizen_id = e.citizen_id FOR UPDATE;
    SELECT c.awarded_xp, c.xp_event_id INTO awarded, xp_eid
      FROM public.imap_reward_credit(e.citizen_id, cash, tier_row.xp_activity_key, 'imap-encounter:' || e.id::text) c;
  END IF;

  -- The unique index is the final duplicate guard: a conflict aborts the whole transaction.
  INSERT INTO public.imap_reward_ledger (kind, citizen_id, encounter_id, category, walk_day, tier, status, reason,
                                         cash, xp, xp_event_id, config_version)
  VALUES ('encounter', e.citizen_id, e.id, e.category, e.walk_day, t, st, rsn,
          cash, awarded, xp_eid, cfg.config_version)
  RETURNING * INTO entry;

  RETURN (coalesce(e.outcome, '{}'::jsonb) - 'simulated_money' - 'simulated_xp')
    || jsonb_build_object('simulated', false, 'payable', true,
         'reward', jsonb_build_object('status', entry.status, 'reason', entry.reason, 'tier', entry.tier,
                                      'money', to_char(entry.cash, 'FM999999990.00'), 'xp', entry.xp));
END;
$$;

CREATE FUNCTION public.imap_reward_on_encounter_update() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.settlement IS DISTINCT FROM OLD.settlement THEN
    RAISE EXCEPTION 'An encounter''s settlement is permanent.' USING ERRCODE = '42501';
  END IF;
  IF OLD.status = 'open' AND NEW.status = 'resolved' AND NEW.settlement = 'payable_v1'
     AND NEW.category IN ('trivia', 'moral', 'rare') THEN
    NEW.outcome := public.imap_reward_settle_encounter(NEW);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER imap_reward_settle BEFORE UPDATE ON public.imap_encounters
  FOR EACH ROW EXECUTE FUNCTION public.imap_reward_on_encounter_update();

-- ---------------------------------------------------------------------
-- 9. Lap completion rewards. Runs inside imap_take_step's transaction (walk state already
--    locked). Laps completed while payouts are off keep reward_status 'not_configured'
--    and are never paid later.
-- ---------------------------------------------------------------------
CREATE FUNCTION public.imap_reward_on_lap_completed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE cfg public.imap_reward_settings; awarded bigint; xp_eid bigint;
BEGIN
  SELECT * INTO cfg FROM public.imap_reward_settings WHERE singleton FOR SHARE;
  IF NOT cfg.payouts_enabled THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.citizen_private WHERE citizen_id = NEW.citizen_id FOR UPDATE;
  SELECT c.awarded_xp, c.xp_event_id INTO awarded, xp_eid
    FROM public.imap_reward_credit(NEW.citizen_id, cfg.lap_cash, 'imap_lap',
         'imap-lap:' || NEW.walk_day::text || ':' || NEW.lap_number::text) c;
  INSERT INTO public.imap_reward_ledger (kind, citizen_id, walk_day, lap_number, status, cash, xp, xp_event_id, config_version)
  VALUES ('lap', NEW.citizen_id, NEW.walk_day, NEW.lap_number, 'paid', cfg.lap_cash,
          coalesce(awarded, 0), xp_eid, cfg.config_version);
  UPDATE public.imap_lap_completions SET reward_status = 'paid'
   WHERE citizen_id = NEW.citizen_id AND walk_day = NEW.walk_day AND lap_number = NEW.lap_number;
  RETURN NULL;
END;
$$;
CREATE TRIGGER imap_reward_lap AFTER INSERT ON public.imap_lap_completions
  FOR EACH ROW EXECUTE FUNCTION public.imap_reward_on_lap_completed();

-- ---------------------------------------------------------------------
-- 10. Browser RPC: the signed-in citizen's own iMap reward summary (read-only).
-- ---------------------------------------------------------------------
CREATE FUNCTION public.imap_get_reward_summary() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE citizen uuid; today date := public.imap_walk_today(); enabled boolean;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000'; END IF;
  SELECT c.id INTO citizen FROM public.citizens c WHERE c.auth_user_id = auth.uid();
  IF citizen IS NULL THEN RAISE EXCEPTION 'Citizen profile not found.' USING ERRCODE = 'P0002'; END IF;
  SELECT payouts_enabled INTO enabled FROM public.imap_reward_settings WHERE singleton;
  RETURN jsonb_build_object(
    'payouts_enabled', coalesce(enabled, false),
    'walk_day', today,
    'today', (SELECT jsonb_build_object(
        'money', to_char(coalesce(sum(l.cash), 0), 'FM999999990.00'),
        'xp', coalesce(sum(l.xp), 0),
        'encounters_paid', count(*) FILTER (WHERE l.kind = 'encounter' AND l.status = 'paid'),
        'laps_paid', count(*) FILTER (WHERE l.kind = 'lap'))
      FROM public.imap_reward_ledger l WHERE l.citizen_id = citizen AND l.walk_day = today),
    'recent', coalesce((SELECT jsonb_agg(x ORDER BY x.id DESC) FROM (
        SELECT l.id, l.kind, l.category, l.tier, l.status, l.reason, l.lap_number,
               to_char(l.cash, 'FM999999990.00') AS money, l.xp, l.walk_day, l.created_at
          FROM public.imap_reward_ledger l WHERE l.citizen_id = citizen ORDER BY l.id DESC LIMIT 10) x), '[]'::jsonb),
    'server_now', now());
END;
$$;

-- ---------------------------------------------------------------------
-- 11. Server-only payout switch (emergency stop / activation). Audited, idempotent.
--     Executable by service_role (SQL editor / trusted backend) only.
-- ---------------------------------------------------------------------
CREATE FUNCTION public.imap_admin_set_payouts(p_enabled boolean, p_actor text, p_reason text, p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE prior public.imap_reward_admin_audit; previous boolean;
BEGIN
  IF p_enabled IS NULL OR p_request_id IS NULL OR length(btrim(coalesce(p_actor, ''))) < 3
     OR length(btrim(coalesce(p_reason, ''))) < 5 THEN
    RAISE EXCEPTION 'Enabled flag, request id, actor and a reason (5+ characters) are required.' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO prior FROM public.imap_reward_admin_audit WHERE request_id = p_request_id;
  IF prior.id IS NOT NULL THEN
    RETURN jsonb_build_object('result', 'replayed', 'audit_id', prior.id, 'payouts_enabled', prior.payouts_enabled);
  END IF;
  SELECT payouts_enabled INTO previous FROM public.imap_reward_settings WHERE singleton FOR UPDATE;
  UPDATE public.imap_reward_settings SET payouts_enabled = p_enabled, updated_at = now() WHERE singleton;
  INSERT INTO public.imap_reward_admin_audit (request_id, payouts_enabled, previous_enabled, actor, reason, db_role)
  VALUES (p_request_id, p_enabled, previous, btrim(p_actor), btrim(p_reason),
          coalesce(nullif(current_setting('role', true), 'none'), session_user))
  RETURNING * INTO prior;
  RETURN jsonb_build_object('result', 'updated', 'audit_id', prior.id, 'payouts_enabled', p_enabled, 'previous', previous);
END;
$$;

-- ---------------------------------------------------------------------
-- 12. Function privileges.
-- ---------------------------------------------------------------------
REVOKE ALL ON FUNCTION
  public.imap_encounter_reward_tiers_guard(), public.imap_reward_ledger_guard(),
  public.imap_reward_credit(uuid, numeric, text, text), public.imap_reward_assign_settlement(),
  public.imap_reward_settle_encounter(public.imap_encounters), public.imap_reward_on_encounter_update(),
  public.imap_reward_on_lap_completed(), public.imap_get_reward_summary(),
  public.imap_admin_set_payouts(boolean, text, text, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.imap_get_reward_summary() TO authenticated;
GRANT EXECUTE ON FUNCTION public.imap_admin_set_payouts(boolean, text, text, uuid) TO service_role;

COMMIT;
