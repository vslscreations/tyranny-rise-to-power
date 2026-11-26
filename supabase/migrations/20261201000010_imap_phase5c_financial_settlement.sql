-- =====================================================================
-- iMap Phase 5C — moral penalties, optional investments and Petty Crime settlement.
-- Forward-only. Requires 20261201000001 (reward settlement). Compatible with Copilot's
-- 20261201000002 (MoneyTree payable bridge): MoneyTree is untouched here.
-- Numbering: 20261201000003–09 are left for Copilot; Phase 5 settlement uses 0010+.
--
-- Owner decisions P5.14–P5.22 (2026-11-26):
--   Moral loss       Common $3 · Moderate $6 · High $15 · Exceptional $50, never more than
--                    floor(10% of available balance); never negative; 0 XP.
--   Investment       stake = floor(10% of available balance), min $1, cap $100; explicit choice;
--                    immediate settlement; one open obligation at a time; declining costs nothing.
--                    Outcomes 10% ×2.00 · 30% ×1.50 · 20% ×1.00 · 20% ×0.50 · 20% ×0 (EV 95%).
--   Petty Crime      40% no loss · 30% 2% · 20% 5% · 10% 10% of available balance, each rounded
--                    down to whole dollars; at most $100 and at most floor(10% of balance) per
--                    encounter; never negative; 0 XP; existing XP never deducted.
--   Emergency stop   withheld outcomes are forfeited (no gain and no loss), never settled later.
--
-- UNRESOLVED (owner): gross-return rounding for odd stakes (×1.50 and ×0.50 produce $0.50).
--   imap_financial_settings.investment_return_rounding defaults to 'unresolved'; while it is,
--   an accepted investment settles as 'withheld' / 'rounding_unresolved' with no money moved.
--
-- Nothing here enables a category, changes weights, or edits approved content: losses and
-- investments apply only to content versions whose choices are explicitly mapped in
-- imap_encounter_choice_effects (insert-only, loaded through the private content workflow).
-- Future crime classes (e.g. Major Crime) are rows in imap_crime_classes / imap_crime_outcomes;
-- only Petty Crime exists and is locked.
-- =====================================================================
BEGIN;

-- 1. Locked configuration ------------------------------------------------
CREATE TABLE public.imap_financial_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  config_version integer NOT NULL DEFAULT 2 CHECK (config_version = 2),
  balance_loss_pct_cap numeric(6,4) NOT NULL DEFAULT 0.10 CHECK (balance_loss_pct_cap = 0.10),
  investment_stake_pct numeric(6,4) NOT NULL DEFAULT 0.10 CHECK (investment_stake_pct = 0.10),
  investment_stake_min numeric(12,2) NOT NULL DEFAULT 1.00 CHECK (investment_stake_min = 1.00),
  investment_stake_cap numeric(12,2) NOT NULL DEFAULT 100.00 CHECK (investment_stake_cap = 100.00),
  investment_return_rounding text NOT NULL DEFAULT 'unresolved' CHECK (investment_return_rounding IN
    ('unresolved', 'exact_cents', 'floor_dollar', 'half_up_dollar', 'half_even_dollar')),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.imap_financial_settings DEFAULT VALUES;

CREATE TABLE public.imap_moral_loss_tiers (
  tier text PRIMARY KEY,
  loss numeric(12,2) NOT NULL,
  CONSTRAINT imap_moral_loss_tiers_approved CHECK ((tier, loss) IN
    (('common', 3.00), ('moderate', 6.00), ('high', 15.00), ('exceptional', 50.00)))
);
INSERT INTO public.imap_moral_loss_tiers VALUES ('common', 3), ('moderate', 6), ('high', 15), ('exceptional', 50);

CREATE TABLE public.imap_investment_outcomes (
  outcome_key text PRIMARY KEY,
  sort_order integer NOT NULL UNIQUE,
  probability_bp integer NOT NULL,
  gross_multiplier numeric(6,4) NOT NULL,
  CONSTRAINT imap_investment_outcomes_approved CHECK ((outcome_key, sort_order, probability_bp, gross_multiplier) IN (
    ('double',   1, 1000, 2.00), ('strong',  2, 3000, 1.50), ('even', 3, 2000, 1.00),
    ('half',     4, 2000, 0.50), ('total_loss', 5, 2000, 0.00)))
);
INSERT INTO public.imap_investment_outcomes VALUES
  ('double', 1, 1000, 2.00), ('strong', 2, 3000, 1.50), ('even', 3, 2000, 1.00), ('half', 4, 2000, 0.50), ('total_loss', 5, 2000, 0.00);

-- Crime classes: Petty Crime only. A future class (e.g. Major Crime) needs its own approved rows,
-- its own limits and a migration that widens these locks; settlement code is class-driven.
CREATE TABLE public.imap_crime_classes (
  crime_class text PRIMARY KEY,
  max_loss numeric(12,2) NOT NULL CHECK (max_loss > 0),
  max_loss_pct numeric(6,4) NOT NULL CHECK (max_loss_pct > 0 AND max_loss_pct <= 0.10),
  CONSTRAINT imap_crime_classes_approved CHECK ((crime_class, max_loss, max_loss_pct) IN (('petty', 100.00, 0.10)))
);
INSERT INTO public.imap_crime_classes VALUES ('petty', 100.00, 0.10);

CREATE TABLE public.imap_crime_outcomes (
  crime_class text NOT NULL REFERENCES public.imap_crime_classes(crime_class),
  outcome_key text NOT NULL,
  sort_order integer NOT NULL,
  probability_bp integer NOT NULL,
  loss_pct numeric(6,4) NOT NULL,
  PRIMARY KEY (crime_class, outcome_key),
  UNIQUE (crime_class, sort_order),
  CONSTRAINT imap_crime_outcomes_approved CHECK ((crime_class, outcome_key, sort_order, probability_bp, loss_pct) IN (
    ('petty', 'no_loss', 1, 4000, 0.00), ('petty', 'minor', 2, 3000, 0.02),
    ('petty', 'moderate', 3, 2000, 0.05), ('petty', 'severe', 4, 1000, 0.10)))
);
INSERT INTO public.imap_crime_outcomes VALUES
  ('petty', 'no_loss', 1, 4000, 0), ('petty', 'minor', 2, 3000, 0.02), ('petty', 'moderate', 3, 2000, 0.05), ('petty', 'severe', 4, 1000, 0.10);

-- 2. Choice effects for versioned content (private workflow; insert-only) ----------
-- effect: moral_loss (moral; amount from the choice's tier) · investment / decline (financial)
--         · crime (crime; crime_class required). Choices without a row keep Phase 5B behavior.
CREATE TABLE public.imap_encounter_choice_effects (
  definition_id uuid NOT NULL,
  version integer NOT NULL,
  choice_key text NOT NULL,
  effect text NOT NULL CHECK (effect IN ('moral_loss', 'investment', 'decline', 'crime')),
  crime_class text REFERENCES public.imap_crime_classes(crime_class),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (definition_id, version, choice_key),
  FOREIGN KEY (definition_id, version) REFERENCES public.imap_encounter_versions(definition_id, version) ON DELETE RESTRICT,
  CHECK ((effect = 'crime') = (crime_class IS NOT NULL))
);

CREATE FUNCTION public.imap_encounter_choice_effects_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE cat text; k text; t text;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Choice effects of a content version are permanent.' USING ERRCODE = '42501';
  END IF;
  SELECT d.category, v.kind INTO cat, k FROM public.imap_encounter_definitions d
    JOIN public.imap_encounter_versions v ON v.definition_id = d.id AND v.version = NEW.version
   WHERE d.id = NEW.definition_id;
  IF k IS DISTINCT FROM 'choice' OR NOT EXISTS (SELECT 1 FROM public.imap_encounter_choices c
       WHERE c.definition_id = NEW.definition_id AND c.version = NEW.version AND c.choice_key = NEW.choice_key) THEN
    RAISE EXCEPTION 'Effects apply only to an existing choice of a choice-kind version.' USING ERRCODE = '23503';
  END IF;
  IF NEW.effect = 'moral_loss' THEN
    IF cat <> 'moral' THEN RAISE EXCEPTION 'Moral losses apply only to moral encounters.' USING ERRCODE = '23514'; END IF;
    SELECT r.tier INTO t FROM public.imap_encounter_reward_tiers r
     WHERE r.definition_id = NEW.definition_id AND r.version = NEW.version AND r.choice_key = NEW.choice_key;
    IF t IS NULL OR t = 'none' THEN
      RAISE EXCEPTION 'A moral loss needs a Common–Exceptional tier row first.' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.effect IN ('investment', 'decline') AND cat <> 'financial' THEN
    RAISE EXCEPTION 'Investments apply only to financial encounters.' USING ERRCODE = '23514';
  ELSIF NEW.effect = 'crime' AND cat <> 'crime' THEN
    RAISE EXCEPTION 'Crime outcomes apply only to crime encounters.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER imap_encounter_choice_effects_guard BEFORE INSERT OR UPDATE OR DELETE ON public.imap_encounter_choice_effects
  FOR EACH ROW EXECUTE FUNCTION public.imap_encounter_choice_effects_guard();

-- 3. Investment obligations (one open per citizen; created and settled atomically) -----
CREATE TABLE public.imap_investments (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  citizen_id uuid NOT NULL REFERENCES public.citizens(id) ON DELETE CASCADE,
  encounter_id uuid NOT NULL UNIQUE,
  balance_before numeric(12,2) NOT NULL CHECK (balance_before >= 0),
  stake numeric(12,2) NOT NULL CHECK (stake >= 1 AND stake <= 100 AND stake = trunc(stake)),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'settled')),
  roll integer CHECK (roll BETWEEN 0 AND 9999),
  outcome_key text REFERENCES public.imap_investment_outcomes(outcome_key),
  gross_return numeric(12,2) CHECK (gross_return >= 0),
  rounding text,
  created_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz,
  CHECK ((status = 'settled') = (outcome_key IS NOT NULL AND gross_return IS NOT NULL AND settled_at IS NOT NULL))
);
CREATE UNIQUE INDEX imap_investments_one_open ON public.imap_investments (citizen_id) WHERE status = 'open';

CREATE FUNCTION public.imap_investments_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM public.citizens c WHERE c.id = OLD.citizen_id) THEN
      RAISE EXCEPTION 'Investment records are permanent.' USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status <> 'open' OR NEW.status <> 'settled' OR NEW.citizen_id <> OLD.citizen_id
     OR NEW.encounter_id <> OLD.encounter_id OR NEW.stake <> OLD.stake OR NEW.balance_before <> OLD.balance_before THEN
    RAISE EXCEPTION 'An investment can only move once from open to settled.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER imap_investments_guard BEFORE UPDATE OR DELETE ON public.imap_investments
  FOR EACH ROW EXECUTE FUNCTION public.imap_investments_guard();

-- 4. Ledger: debits, investment settlement and audit detail -------------------------
ALTER TABLE public.imap_reward_ledger
  ADD COLUMN debit numeric(12,2) NOT NULL DEFAULT 0 CHECK (debit >= 0),
  ADD COLUMN balance_before numeric(12,2),
  ADD COLUMN detail jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(detail) = 'object');
ALTER TABLE public.imap_reward_ledger
  DROP CONSTRAINT imap_reward_ledger_status_check,
  DROP CONSTRAINT imap_reward_ledger_reason_check,
  DROP CONSTRAINT imap_reward_ledger_shape,
  DROP CONSTRAINT imap_reward_ledger_paid,
  DROP CONSTRAINT imap_reward_ledger_unpaid_zero;
ALTER TABLE public.imap_reward_ledger
  ADD CONSTRAINT imap_reward_ledger_status_check CHECK (status IN ('paid', 'charged', 'settled', 'no_reward', 'withheld', 'declined')),
  ADD CONSTRAINT imap_reward_ledger_reason_check CHECK (reason IN ('incorrect', 'no_reward_tier', 'payouts_disabled', 'tier_unmapped',
    'effect_unmapped', 'no_loss', 'below_minimum', 'rounding_unresolved', 'declined')),
  ADD CONSTRAINT imap_reward_ledger_shape CHECK (
    (kind = 'encounter' AND encounter_id IS NOT NULL AND lap_number IS NULL
       AND category IN ('trivia', 'moral', 'rare', 'financial', 'crime'))
    OR (kind = 'lap' AND encounter_id IS NULL AND lap_number IS NOT NULL AND category IS NULL AND status = 'paid')),
  ADD CONSTRAINT imap_reward_ledger_paid CHECK ((status IN ('paid', 'charged', 'settled')) = (reason IS NULL)),
  -- money moves only for paid (credit), charged (debit) and settled (stake debit + gross credit);
  -- XP only for paid; negative outcomes never carry XP.
  ADD CONSTRAINT imap_reward_ledger_amounts CHECK (
    (status = 'paid'    AND cash > 0  AND debit = 0) OR
    (status = 'charged' AND cash = 0  AND debit > 0 AND xp = 0 AND xp_event_id IS NULL) OR
    (status = 'settled' AND debit > 0 AND xp = 0 AND xp_event_id IS NULL) OR
    (status IN ('no_reward', 'withheld', 'declined') AND cash = 0 AND debit = 0 AND xp = 0 AND xp_event_id IS NULL));

-- 5. Access ---------------------------------------------------------------------
ALTER TABLE public.imap_financial_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imap_moral_loss_tiers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imap_investment_outcomes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imap_crime_classes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imap_crime_outcomes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imap_encounter_choice_effects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imap_investments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.imap_financial_settings, public.imap_moral_loss_tiers, public.imap_investment_outcomes,
  public.imap_crime_classes, public.imap_crime_outcomes, public.imap_encounter_choice_effects, public.imap_investments
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.imap_investments_id_seq FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.imap_financial_settings, public.imap_moral_loss_tiers, public.imap_investment_outcomes,
  public.imap_crime_classes, public.imap_crime_outcomes, public.imap_encounter_choice_effects, public.imap_investments TO service_role;

-- 6. Debit helper (internal). Caller holds the citizen_private row lock. -------------------
CREATE FUNCTION public.imap_settlement_debit(p_citizen uuid, p_amount numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE previous_flag text; bal numeric; recipient uuid;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN RETURN; END IF;
  SELECT balance INTO bal FROM public.citizen_private WHERE citizen_id = p_citizen;
  IF bal IS NULL OR bal < p_amount THEN
    RAISE EXCEPTION 'Settlement would make a balance negative.' USING ERRCODE = '23514';
  END IF;
  previous_flag := current_setting('app.imap_reward_credit', true);
  PERFORM set_config('app.imap_reward_credit', 'on', true);
  UPDATE public.citizen_private SET balance = balance - p_amount WHERE citizen_id = p_citizen;
  PERFORM set_config('app.imap_reward_credit', coalesce(previous_flag, 'off'), true);
  SELECT c.auth_user_id INTO recipient FROM public.citizens c WHERE c.id = p_citizen;
  IF recipient IS NOT NULL THEN
    PERFORM realtime.send(jsonb_build_object('source', 'imap'), 'balance_changed', 'citizen-balance:' || recipient::text, true);
  END IF;
END;
$$;

-- Whole-dollar floor of a percentage of a balance (P5.16/P5.17 rounding).
CREATE FUNCTION public.imap_floor_dollars(p_amount numeric) RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$ SELECT greatest(floor(p_amount), 0)::numeric(12,2) $$;

-- Gross return under an owner-approved rounding mode ('unresolved' returns NULL).
CREATE FUNCTION public.imap_investment_gross(p_stake numeric, p_multiplier numeric, p_mode text) RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE p_mode
    WHEN 'exact_cents'      THEN round(p_stake * p_multiplier, 2)
    WHEN 'floor_dollar'     THEN floor(p_stake * p_multiplier)
    WHEN 'half_up_dollar'   THEN round(p_stake * p_multiplier, 0)
    WHEN 'half_even_dollar' THEN CASE WHEN p_stake * p_multiplier - floor(p_stake * p_multiplier) = 0.5
                                      THEN floor(p_stake * p_multiplier) + (floor(p_stake * p_multiplier)::bigint % 2)
                                      ELSE round(p_stake * p_multiplier, 0) END
  END::numeric(12,2)
$$;

-- Investment stake for an available balance: floor(10%), min $1, cap $100; NULL below $1.
CREATE FUNCTION public.imap_investment_stake(p_balance numeric) RETURNS numeric
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE WHEN p_balance IS NULL OR p_balance < s.investment_stake_min THEN NULL
    ELSE least(s.investment_stake_cap, greatest(s.investment_stake_min, floor(p_balance * s.investment_stake_pct)))::numeric(12,2) END
  FROM public.imap_financial_settings s WHERE s.singleton
$$;

-- Deterministic outcome pickers: roll in [0, 10000) → outcome by cumulative probability in sort order.
CREATE FUNCTION public.imap_pick_crime_outcome(p_class text, p_roll integer) RETURNS public.imap_crime_outcomes
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT o.crime_class, o.outcome_key, o.sort_order, o.probability_bp, o.loss_pct
    FROM (SELECT x.*, sum(x.probability_bp) OVER (ORDER BY x.sort_order) AS ub
            FROM public.imap_crime_outcomes x WHERE x.crime_class = p_class) o
   WHERE p_roll >= 0 AND p_roll < o.ub ORDER BY o.ub LIMIT 1
$$;
CREATE FUNCTION public.imap_pick_investment_outcome(p_roll integer) RETURNS public.imap_investment_outcomes
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT o.outcome_key, o.sort_order, o.probability_bp, o.gross_multiplier
    FROM (SELECT x.*, sum(x.probability_bp) OVER (ORDER BY x.sort_order) AS ub FROM public.imap_investment_outcomes x) o
   WHERE p_roll >= 0 AND p_roll < o.ub ORDER BY o.ub LIMIT 1
$$;

-- 7. Settlement (replaces the 5B function; trivia/moral/rare gains unchanged) ----------
CREATE OR REPLACE FUNCTION public.imap_reward_settle_encounter(e public.imap_encounters) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  cfg public.imap_reward_settings; fin public.imap_financial_settings;
  k text; correct boolean; t text; tier_row public.imap_reward_tiers; eff public.imap_encounter_choice_effects;
  st text := 'paid'; rsn text; cash numeric(12,2) := 0; debit numeric(12,2) := 0;
  awarded bigint := 0; xp_eid bigint; bal numeric(12,2); det jsonb := '{}'::jsonb;
  r integer; io public.imap_investment_outcomes; co public.imap_crime_outcomes; cc public.imap_crime_classes;
  stake numeric(12,2); inv_id bigint; entry public.imap_reward_ledger;
BEGIN
  IF e.settlement <> 'payable_v1' OR e.content_status <> 'approved' THEN
    RAISE EXCEPTION 'Simulated encounters can never be paid.' USING ERRCODE = '42501';
  END IF;
  IF e.category NOT IN ('trivia', 'moral', 'rare', 'financial', 'crime') THEN
    RAISE EXCEPTION 'iMap does not settle % encounters.', e.category USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.imap_reward_ledger l WHERE l.kind = 'encounter' AND l.encounter_id = e.id) THEN
    RAISE EXCEPTION 'Encounter % is already settled.', e.id USING ERRCODE = '23505';
  END IF;
  SELECT * INTO cfg FROM public.imap_reward_settings WHERE singleton FOR SHARE;
  SELECT * INTO fin FROM public.imap_financial_settings WHERE singleton FOR SHARE;
  SELECT v.kind INTO k FROM public.imap_encounter_versions v WHERE v.definition_id = e.definition_id AND v.version = e.version;
  SELECT * INTO eff FROM public.imap_encounter_choice_effects x
   WHERE x.definition_id = e.definition_id AND x.version = e.version AND x.choice_key = e.choice_key;

  -- Tier lookup (gains and moral losses).
  IF k = 'trivia' THEN
    SELECT c.is_correct INTO correct FROM public.imap_encounter_choices c
     WHERE c.definition_id = e.definition_id AND c.version = e.version AND c.choice_key = e.choice_key;
    IF correct THEN
      SELECT x.tier INTO t FROM public.imap_encounter_reward_tiers x
       WHERE x.definition_id = e.definition_id AND x.version = e.version AND x.choice_key = '*';
    ELSE t := 'none'; st := 'no_reward'; rsn := 'incorrect'; END IF;
  ELSE
    SELECT x.tier INTO t FROM public.imap_encounter_reward_tiers x
     WHERE x.definition_id = e.definition_id AND x.version = e.version AND x.choice_key = e.choice_key;
  END IF;

  IF rsn IS NOT NULL THEN
    NULL;
  ELSIF e.category IN ('financial', 'crime') AND eff.effect IS NULL THEN
    st := 'withheld'; rsn := 'effect_unmapped';
  ELSIF e.category NOT IN ('financial', 'crime') AND t IS NULL THEN
    st := 'withheld'; rsn := 'tier_unmapped';
  ELSIF NOT cfg.payouts_enabled THEN
    st := 'withheld'; rsn := 'payouts_disabled';          -- emergency stop: no gain and no loss
  ELSIF eff.effect = 'decline' THEN
    st := 'declined'; rsn := 'declined';
  ELSIF eff.effect IS NULL AND t = 'none' THEN
    st := 'no_reward'; rsn := 'no_reward_tier';
  END IF;

  IF st = 'paid' AND eff.effect IS NULL THEN
    -- Positive tier reward (Phase 5B).
    SELECT * INTO tier_row FROM public.imap_reward_tiers WHERE tier = t;
    cash := tier_row.cash;
    PERFORM 1 FROM public.citizen_private WHERE citizen_id = e.citizen_id FOR UPDATE;
    SELECT balance INTO bal FROM public.citizen_private WHERE citizen_id = e.citizen_id;
    SELECT c.awarded_xp, c.xp_event_id INTO awarded, xp_eid
      FROM public.imap_reward_credit(e.citizen_id, cash, tier_row.xp_activity_key, 'imap-encounter:' || e.id::text) c;

  ELSIF st = 'paid' AND eff.effect = 'moral_loss' THEN
    SELECT balance INTO bal FROM public.citizen_private WHERE citizen_id = e.citizen_id FOR UPDATE;
    SELECT least(m.loss, public.imap_floor_dollars(bal * fin.balance_loss_pct_cap), public.imap_floor_dollars(bal))
      INTO debit FROM public.imap_moral_loss_tiers m WHERE m.tier = t;
    det := jsonb_build_object('effect', 'moral_loss', 'tier_loss', (SELECT loss FROM public.imap_moral_loss_tiers WHERE tier = t));
    IF debit > 0 THEN st := 'charged'; PERFORM public.imap_settlement_debit(e.citizen_id, debit);
    ELSE st := 'no_reward'; rsn := 'no_loss'; debit := 0; END IF;

  ELSIF st = 'paid' AND eff.effect = 'crime' THEN
    SELECT * INTO cc FROM public.imap_crime_classes WHERE crime_class = eff.crime_class;
    SELECT balance INTO bal FROM public.citizen_private WHERE citizen_id = e.citizen_id FOR UPDATE;
    r := public.imap_encounter_roll(10000);
    co := public.imap_pick_crime_outcome(cc.crime_class, r);
    debit := least(public.imap_floor_dollars(bal * co.loss_pct), cc.max_loss,
                   public.imap_floor_dollars(bal * least(cc.max_loss_pct, fin.balance_loss_pct_cap)), public.imap_floor_dollars(bal));
    det := jsonb_build_object('effect', 'crime', 'crime_class', cc.crime_class, 'outcome', co.outcome_key, 'roll', r,
                              'loss_pct', co.loss_pct, 'max_loss', cc.max_loss);
    IF debit > 0 THEN st := 'charged'; PERFORM public.imap_settlement_debit(e.citizen_id, debit);
    ELSE st := 'no_reward'; rsn := 'no_loss'; debit := 0; END IF;

  ELSIF st = 'paid' AND eff.effect = 'investment' THEN
    SELECT balance INTO bal FROM public.citizen_private WHERE citizen_id = e.citizen_id FOR UPDATE;
    stake := public.imap_investment_stake(bal);
    IF stake IS NULL THEN
      st := 'no_reward'; rsn := 'below_minimum';
      det := jsonb_build_object('effect', 'investment');
    ELSIF fin.investment_return_rounding = 'unresolved' THEN
      st := 'withheld'; rsn := 'rounding_unresolved';
      det := jsonb_build_object('effect', 'investment', 'stake_quote', stake);
    ELSE
      INSERT INTO public.imap_investments (citizen_id, encounter_id, balance_before, stake)
      VALUES (e.citizen_id, e.id, bal, stake) RETURNING id INTO inv_id;  -- one open obligation (unique index)
      r := public.imap_encounter_roll(10000);
      io := public.imap_pick_investment_outcome(r);
      cash := public.imap_investment_gross(stake, io.gross_multiplier, fin.investment_return_rounding);
      debit := stake; st := 'settled';
      PERFORM public.imap_settlement_debit(e.citizen_id, stake);
      IF cash > 0 THEN
        PERFORM 1 FROM public.imap_reward_credit(e.citizen_id, cash, NULL, 'imap-investment:' || e.id::text);  -- NULL XP key: no XP
      END IF;
      UPDATE public.imap_investments SET status = 'settled', roll = r, outcome_key = io.outcome_key,
        gross_return = cash, rounding = fin.investment_return_rounding, settled_at = now() WHERE id = inv_id;
      det := jsonb_build_object('effect', 'investment', 'investment_id', inv_id, 'stake', stake, 'outcome', io.outcome_key,
                                'multiplier', io.gross_multiplier, 'roll', r, 'rounding', fin.investment_return_rounding);
    END IF;
  END IF;

  INSERT INTO public.imap_reward_ledger (kind, citizen_id, encounter_id, category, walk_day, tier, status, reason,
                                         cash, debit, xp, xp_event_id, balance_before, detail, config_version)
  VALUES ('encounter', e.citizen_id, e.id, e.category, e.walk_day, t, st, rsn,
          cash, debit, awarded, xp_eid, bal, det, fin.config_version)
  RETURNING * INTO entry;

  RETURN (coalesce(e.outcome, '{}'::jsonb) - 'simulated_money' - 'simulated_xp')
    || jsonb_build_object('simulated', false, 'payable', true,
         'reward', jsonb_build_object('status', entry.status, 'reason', entry.reason, 'tier', entry.tier,
             'money', to_char(entry.cash, 'FM999999990.00'), 'loss', to_char(entry.debit, 'FM999999990.00'),
             'net', to_char(entry.cash - entry.debit, 'FM999999990.00'), 'xp', entry.xp,
             'effect', entry.detail ->> 'effect', 'outcome', entry.detail ->> 'outcome',
             'stake', CASE WHEN entry.detail ? 'stake' THEN to_char((entry.detail ->> 'stake')::numeric, 'FM999999990.00') END));
END;
$$;

-- Settle financial and crime categories too (they remain disabled until enabled separately).
CREATE OR REPLACE FUNCTION public.imap_reward_on_encounter_update() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.settlement IS DISTINCT FROM OLD.settlement THEN
    RAISE EXCEPTION 'An encounter''s settlement is permanent.' USING ERRCODE = '42501';
  END IF;
  IF OLD.status = 'open' AND NEW.status = 'resolved' AND NEW.settlement = 'payable_v1'
     AND NEW.category IN ('trivia', 'moral', 'rare', 'financial', 'crime') THEN
    NEW.outcome := public.imap_reward_settle_encounter(NEW);
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.imap_reward_assign_settlement() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE enabled boolean;
BEGIN
  SELECT payouts_enabled INTO enabled FROM public.imap_reward_settings WHERE singleton FOR SHARE;
  IF coalesce(enabled, false) AND NEW.content_status = 'approved'
     AND NEW.category IN ('trivia', 'moral', 'rare', 'moneytree', 'financial', 'crime') THEN
    NEW.settlement := 'payable_v1';
    NEW.presentation := NEW.presentation || jsonb_build_object('simulated', false, 'payable', true);
  ELSE
    NEW.settlement := 'simulated_never_payable';
  END IF;
  RETURN NEW;
END;
$$;

-- 8. Investment quote for explicit consent (read-only; caller's own open encounter) ------
CREATE FUNCTION public.imap_get_investment_quote(p_encounter_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE citizen uuid; e public.imap_encounters; bal numeric; fin public.imap_financial_settings;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000'; END IF;
  SELECT c.id INTO citizen FROM public.citizens c WHERE c.auth_user_id = auth.uid();
  SELECT * INTO e FROM public.imap_encounters x WHERE x.id = p_encounter_id AND x.citizen_id = citizen;
  IF e.id IS NULL OR e.status <> 'open' OR e.category <> 'financial' THEN
    RETURN jsonb_build_object('result', 'not_found');
  END IF;
  SELECT balance INTO bal FROM public.citizen_private WHERE citizen_id = citizen;
  SELECT * INTO fin FROM public.imap_financial_settings WHERE singleton;
  RETURN jsonb_build_object('result', 'ok', 'payable', e.settlement = 'payable_v1',
    'stake', to_char(public.imap_investment_stake(bal), 'FM999999990.00'),
    'eligible', public.imap_investment_stake(bal) IS NOT NULL,
    'settles_now', fin.investment_return_rounding <> 'unresolved',
    'outcomes', (SELECT jsonb_agg(jsonb_build_object('chance_bp', probability_bp, 'gross_multiplier', gross_multiplier) ORDER BY sort_order)
                   FROM public.imap_investment_outcomes),
    'note', 'Stake is recalculated from your balance at the moment you accept.');
END;
$$;

-- 9. Summary now reports losses and net -----------------------------------------
CREATE OR REPLACE FUNCTION public.imap_get_reward_summary() RETURNS jsonb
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
        'losses', to_char(coalesce(sum(l.debit), 0), 'FM999999990.00'),
        'net', to_char(coalesce(sum(l.cash - l.debit), 0), 'FM999999990.00'),
        'xp', coalesce(sum(l.xp), 0),
        'encounters_paid', count(*) FILTER (WHERE l.kind = 'encounter' AND l.status IN ('paid', 'settled')),
        'laps_paid', count(*) FILTER (WHERE l.kind = 'lap'))
      FROM public.imap_reward_ledger l WHERE l.citizen_id = citizen AND l.walk_day = today),
    'recent', coalesce((SELECT jsonb_agg(x ORDER BY x.id DESC) FROM (
        SELECT l.id, l.kind, l.category, l.tier, l.status, l.reason, l.lap_number,
               to_char(l.cash, 'FM999999990.00') AS money, to_char(l.debit, 'FM999999990.00') AS loss,
               l.xp, l.walk_day, l.created_at
          FROM public.imap_reward_ledger l WHERE l.citizen_id = citizen ORDER BY l.id DESC LIMIT 10) x), '[]'::jsonb),
    'server_now', now());
END;
$$;

-- 10. Privileges ------------------------------------------------------------------
REVOKE ALL ON FUNCTION
  public.imap_encounter_choice_effects_guard(), public.imap_investments_guard(),
  public.imap_settlement_debit(uuid, numeric), public.imap_floor_dollars(numeric),
  public.imap_investment_gross(numeric, numeric, text), public.imap_investment_stake(numeric),
  public.imap_pick_crime_outcome(text, integer), public.imap_pick_investment_outcome(integer),
  public.imap_reward_settle_encounter(public.imap_encounters), public.imap_reward_on_encounter_update(),
  public.imap_reward_assign_settlement(), public.imap_get_investment_quote(uuid), public.imap_get_reward_summary()
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.imap_get_reward_summary(), public.imap_get_investment_quote(uuid) TO authenticated;

COMMIT;
