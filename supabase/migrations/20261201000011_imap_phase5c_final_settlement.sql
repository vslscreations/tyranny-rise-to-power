-- =====================================================================
-- iMap Phase 5C (final) — owner refinements of 2026-11-26. Forward-only; 20261201000010 is
-- not edited. Requires 20261201000010.
--
--   P5.15/P5.18  Whole-dollar economy. Fractional gross returns (×1.50 / ×0.50 on odd stakes)
--                are rounded by ONE server coin flip (equal chance down/up), drawn only during
--                atomic settlement and persisted; the 95% expected gross return is exact for every
--                eligible stake. Replays return the stored outcome; the client cannot influence it.
--   P5.16        Investments need an available balance of at least $10. Stake = floor(10%), $1–$100,
--                so it never exceeds 10% of the balance. The stake is quoted when the encounter is
--                created (shown to the citizen) and re-validated at settlement: the citizen is
--                charged least(quoted stake, stake at settlement) — never more than accepted.
--                Ineligible citizens resolve without payment or loss.
--   P5.19        XP for profitable investments by settled net profit: $1–5 → 1, $6–15 → 2,
--                $16–49 → 3, $50+ → 5. Break-even, losses and declines: 0 XP.
--                Petty Crime: 1 XP only for the "avoided" outcome (40%); a losing outcome whose
--                loss rounds to $0 earns nothing.
--   P5.21        Emergency stop: no gains, no losses, no XP, no level-up cash (unchanged here).
-- Financial and crime categories remain disabled. Major Crime is not implemented.
-- =====================================================================
BEGIN;

-- 1. Settings: randomized whole-dollar rounding (approved) and the $10 minimum balance.
ALTER TABLE public.imap_financial_settings
  DROP CONSTRAINT imap_financial_settings_investment_return_rounding_check,
  DROP CONSTRAINT imap_financial_settings_config_version_check;
UPDATE public.imap_financial_settings SET investment_return_rounding = 'randomized_dollar', config_version = 3;
ALTER TABLE public.imap_financial_settings
  ALTER COLUMN investment_return_rounding SET DEFAULT 'randomized_dollar',
  ALTER COLUMN config_version SET DEFAULT 3,
  ADD CONSTRAINT imap_financial_settings_investment_return_rounding_check CHECK (investment_return_rounding = 'randomized_dollar'),
  ADD CONSTRAINT imap_financial_settings_config_version_check CHECK (config_version = 3),
  ADD COLUMN investment_min_balance numeric(12,2) NOT NULL DEFAULT 10.00 CHECK (investment_min_balance = 10.00);

-- 2. Petty Crime: the 40% outcome is "avoided" (successful avoidance).
ALTER TABLE public.imap_crime_outcomes DROP CONSTRAINT imap_crime_outcomes_approved;
UPDATE public.imap_crime_outcomes SET outcome_key = 'avoided' WHERE crime_class = 'petty' AND outcome_key = 'no_loss';
ALTER TABLE public.imap_crime_outcomes ADD CONSTRAINT imap_crime_outcomes_approved CHECK ((crime_class, outcome_key, sort_order, probability_bp, loss_pct) IN (
  ('petty', 'avoided', 1, 4000, 0.00), ('petty', 'minor', 2, 3000, 0.02),
  ('petty', 'moderate', 3, 2000, 0.05), ('petty', 'severe', 4, 1000, 0.10)));

-- 3. XP rules (awarded only by settlement).
INSERT INTO public.xp_activity_rules (activity_key, xp_amount, enabled) VALUES
  ('imap_investment_profit_small', 1, true), ('imap_investment_profit_medium', 2, true),
  ('imap_investment_profit_large', 3, true), ('imap_investment_profit_major', 5, true),
  ('imap_crime_avoided', 1, true)
ON CONFLICT (activity_key) DO NOTHING;

-- XP key for a settled net profit in whole dollars (NULL = no XP).
CREATE FUNCTION public.imap_investment_profit_xp_key(p_profit numeric) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE WHEN p_profit IS NULL OR p_profit < 1 THEN NULL
              WHEN p_profit <= 5 THEN 'imap_investment_profit_small'
              WHEN p_profit <= 15 THEN 'imap_investment_profit_medium'
              WHEN p_profit < 50 THEN 'imap_investment_profit_large'
              ELSE 'imap_investment_profit_major' END
$$;

-- Unbiased whole-dollar rounding: exact if integral, else floor + coin (coin ∈ {0, 1}).
CREATE FUNCTION public.imap_round_randomized(p_amount numeric, p_coin integer) RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT (CASE WHEN p_amount = floor(p_amount) THEN p_amount ELSE floor(p_amount) + p_coin END)::numeric(12,2)
$$;

-- Stake: NULL below the $10 minimum balance, else floor(10%) capped at $100 (≥ $1 automatically).
CREATE OR REPLACE FUNCTION public.imap_investment_stake(p_balance numeric) RETURNS numeric
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE WHEN p_balance IS NULL OR p_balance < s.investment_min_balance THEN NULL
    ELSE least(s.investment_stake_cap, greatest(s.investment_stake_min, floor(p_balance * s.investment_stake_pct)))::numeric(12,2) END
  FROM public.imap_financial_settings s WHERE s.singleton
$$;

-- 4. Quotes: fixed when a payable financial encounter is created; insert-only.
CREATE TABLE public.imap_investment_quotes (
  encounter_id uuid PRIMARY KEY,
  citizen_id uuid NOT NULL REFERENCES public.citizens(id) ON DELETE CASCADE,
  balance_at_quote numeric(12,2) NOT NULL CHECK (balance_at_quote >= 0),
  quoted_stake numeric(12,2) CHECK (quoted_stake IS NULL OR (quoted_stake BETWEEN 1 AND 100 AND quoted_stake = trunc(quoted_stake))),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.imap_investment_quotes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.imap_investment_quotes FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.imap_investment_quotes TO service_role;

CREATE FUNCTION public.imap_investment_quotes_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'UPDATE' OR EXISTS (SELECT 1 FROM public.citizens c WHERE c.id = OLD.citizen_id) THEN
    RAISE EXCEPTION 'Investment quotes are permanent.' USING ERRCODE = '42501';
  END IF;
  RETURN OLD;
END;
$$;
CREATE TRIGGER imap_investment_quotes_guard BEFORE UPDATE OR DELETE ON public.imap_investment_quotes
  FOR EACH ROW EXECUTE FUNCTION public.imap_investment_quotes_guard();

-- Runs after imap_reward_settlement_assign (trigger names fire alphabetically), so settlement is known.
CREATE FUNCTION public.imap_investment_quote_on_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE bal numeric(12,2); stake numeric(12,2);
BEGIN
  IF NEW.category <> 'financial' OR NEW.settlement <> 'payable_v1' THEN RETURN NEW; END IF;
  SELECT balance INTO bal FROM public.citizen_private WHERE citizen_id = NEW.citizen_id;
  stake := public.imap_investment_stake(coalesce(bal, 0));
  NEW.presentation := NEW.presentation || jsonb_build_object('investment', jsonb_build_object(
    'eligible', stake IS NOT NULL,
    'stake', CASE WHEN stake IS NULL THEN NULL ELSE to_char(stake, 'FM999999990') END,
    'minimum_balance', '10'));
  RETURN NEW;
END;
$$;
CREATE TRIGGER imap_reward_settlement_quote BEFORE INSERT ON public.imap_encounters
  FOR EACH ROW EXECUTE FUNCTION public.imap_investment_quote_on_insert();

CREATE FUNCTION public.imap_investment_quote_record() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE bal numeric(12,2);
BEGIN
  IF NEW.category <> 'financial' OR NEW.settlement <> 'payable_v1' THEN RETURN NULL; END IF;
  SELECT balance INTO bal FROM public.citizen_private WHERE citizen_id = NEW.citizen_id;
  INSERT INTO public.imap_investment_quotes (encounter_id, citizen_id, balance_at_quote, quoted_stake)
  VALUES (NEW.id, NEW.citizen_id, coalesce(bal, 0), (NEW.presentation -> 'investment' ->> 'stake')::numeric);
  RETURN NULL;
END;
$$;
CREATE TRIGGER imap_reward_settlement_quote_record AFTER INSERT ON public.imap_encounters
  FOR EACH ROW EXECUTE FUNCTION public.imap_investment_quote_record();

-- 5. Investment records: persist the exact gross and the single rounding coin.
ALTER TABLE public.imap_investments
  ADD COLUMN quoted_stake numeric(12,2),
  ADD COLUMN gross_exact numeric(12,2),
  ADD COLUMN rounding_coin smallint CHECK (rounding_coin IN (0, 1));
ALTER TABLE public.imap_investments ADD CONSTRAINT imap_investments_whole_dollars
  CHECK (gross_return IS NULL OR gross_return = trunc(gross_return));
-- (Existing guard already limits updates to the single open → settled transition.)

-- 6. Ledger: "avoided" status; XP allowed on profitable settlements and avoidance only.
ALTER TABLE public.imap_reward_ledger
  DROP CONSTRAINT imap_reward_ledger_status_check,
  DROP CONSTRAINT imap_reward_ledger_reason_check,
  DROP CONSTRAINT imap_reward_ledger_paid,
  DROP CONSTRAINT imap_reward_ledger_amounts;
ALTER TABLE public.imap_reward_ledger
  ADD CONSTRAINT imap_reward_ledger_status_check CHECK (status IN ('paid', 'charged', 'settled', 'avoided', 'no_reward', 'withheld', 'declined')),
  ADD CONSTRAINT imap_reward_ledger_reason_check CHECK (reason IN ('incorrect', 'no_reward_tier', 'payouts_disabled', 'tier_unmapped',
    'effect_unmapped', 'no_loss', 'below_minimum', 'rounding_unresolved', 'declined')),
  ADD CONSTRAINT imap_reward_ledger_paid CHECK ((status IN ('paid', 'charged', 'settled', 'avoided')) = (reason IS NULL)),
  ADD CONSTRAINT imap_reward_ledger_amounts CHECK (
    (status = 'paid'    AND cash > 0 AND debit = 0) OR
    (status = 'charged' AND cash = 0 AND debit > 0 AND xp = 0 AND xp_event_id IS NULL) OR
    (status = 'settled' AND debit > 0 AND (cash > debit OR (xp = 0 AND xp_event_id IS NULL))) OR
    (status = 'avoided' AND cash = 0 AND debit = 0) OR
    (status IN ('no_reward', 'withheld', 'declined') AND cash = 0 AND debit = 0 AND xp = 0 AND xp_event_id IS NULL));

-- 7. Settlement (replaces the 0010 body; trivia/moral/rare gains and moral losses unchanged).
CREATE OR REPLACE FUNCTION public.imap_reward_settle_encounter(e public.imap_encounters) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  cfg public.imap_reward_settings; fin public.imap_financial_settings;
  k text; correct boolean; t text; tier_row public.imap_reward_tiers; eff public.imap_encounter_choice_effects;
  st text := 'paid'; rsn text; cash numeric(12,2) := 0; debit numeric(12,2) := 0;
  awarded bigint := 0; xp_eid bigint; bal numeric(12,2); det jsonb := '{}'::jsonb;
  r integer; coin integer; io public.imap_investment_outcomes; co public.imap_crime_outcomes; cc public.imap_crime_classes;
  q public.imap_investment_quotes; cur numeric(12,2); stake numeric(12,2); exact numeric(12,2); xp_key text;
  inv_id bigint; entry public.imap_reward_ledger;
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
    st := 'withheld'; rsn := 'payouts_disabled';          -- emergency stop: nothing moves, nothing later
  ELSIF eff.effect = 'decline' THEN
    st := 'declined'; rsn := 'declined';
  ELSIF eff.effect IS NULL AND t = 'none' THEN
    st := 'no_reward'; rsn := 'no_reward_tier';
  END IF;

  IF st = 'paid' AND eff.effect IS NULL THEN
    SELECT * INTO tier_row FROM public.imap_reward_tiers WHERE tier = t;
    cash := tier_row.cash;
    SELECT balance INTO bal FROM public.citizen_private WHERE citizen_id = e.citizen_id FOR UPDATE;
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
    det := jsonb_build_object('effect', 'crime', 'crime_class', cc.crime_class, 'outcome', co.outcome_key, 'roll', r,
                              'loss_pct', co.loss_pct, 'max_loss', cc.max_loss);
    IF co.outcome_key = 'avoided' THEN
      st := 'avoided';
      SELECT c.awarded_xp, c.xp_event_id INTO awarded, xp_eid
        FROM public.imap_reward_credit(e.citizen_id, 0, 'imap_crime_avoided', 'imap-encounter:' || e.id::text) c;
    ELSE
      debit := least(public.imap_floor_dollars(bal * co.loss_pct), cc.max_loss,
                     public.imap_floor_dollars(bal * least(cc.max_loss_pct, fin.balance_loss_pct_cap)), public.imap_floor_dollars(bal));
      IF debit > 0 THEN st := 'charged'; PERFORM public.imap_settlement_debit(e.citizen_id, debit);
      ELSE st := 'no_reward'; rsn := 'no_loss'; debit := 0; END IF;   -- a losing outcome is never "avoided"
    END IF;

  ELSIF st = 'paid' AND eff.effect = 'investment' THEN
    SELECT balance INTO bal FROM public.citizen_private WHERE citizen_id = e.citizen_id FOR UPDATE;
    SELECT * INTO q FROM public.imap_investment_quotes WHERE encounter_id = e.id;
    cur := public.imap_investment_stake(bal);
    IF q.encounter_id IS NULL OR q.quoted_stake IS NULL OR cur IS NULL THEN
      st := 'no_reward'; rsn := 'below_minimum';          -- ineligible when quoted or now: no payment, no loss
      det := jsonb_build_object('effect', 'investment', 'quoted_stake', q.quoted_stake, 'stake_now', cur);
    ELSE
      stake := least(q.quoted_stake, cur);                -- never more than the citizen accepted
      INSERT INTO public.imap_investments (citizen_id, encounter_id, balance_before, stake, quoted_stake)
      VALUES (e.citizen_id, e.id, bal, stake, q.quoted_stake) RETURNING id INTO inv_id;
      r := public.imap_encounter_roll(10000);
      io := public.imap_pick_investment_outcome(r);
      exact := round(stake * io.gross_multiplier, 2);
      IF exact <> floor(exact) THEN coin := public.imap_encounter_roll(2); END IF;   -- drawn once, persisted
      cash := public.imap_round_randomized(exact, coalesce(coin, 0));
      debit := stake; st := 'settled';
      xp_key := public.imap_investment_profit_xp_key(cash - stake);
      PERFORM public.imap_settlement_debit(e.citizen_id, stake);
      SELECT c.awarded_xp, c.xp_event_id INTO awarded, xp_eid
        FROM public.imap_reward_credit(e.citizen_id, cash, xp_key, 'imap-encounter:' || e.id::text) c;
      UPDATE public.imap_investments SET status = 'settled', roll = r, outcome_key = io.outcome_key, gross_exact = exact,
        rounding_coin = coin, gross_return = cash, rounding = fin.investment_return_rounding, settled_at = now() WHERE id = inv_id;
      det := jsonb_build_object('effect', 'investment', 'investment_id', inv_id, 'stake', stake, 'quoted_stake', q.quoted_stake,
                                'outcome', io.outcome_key, 'multiplier', io.gross_multiplier, 'roll', r, 'gross_exact', exact,
                                'rounding_coin', coin, 'rounding', fin.investment_return_rounding);
    END IF;
  END IF;

  INSERT INTO public.imap_reward_ledger (kind, citizen_id, encounter_id, category, walk_day, tier, status, reason,
                                         cash, debit, xp, xp_event_id, balance_before, detail, config_version)
  VALUES ('encounter', e.citizen_id, e.id, e.category, e.walk_day, t, st, rsn,
          cash, debit, coalesce(awarded, 0), xp_eid, bal, det, fin.config_version)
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

-- 8. Quote RPC: the amount that would be charged now (never more than quoted).
CREATE OR REPLACE FUNCTION public.imap_get_investment_quote(p_encounter_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE citizen uuid; e public.imap_encounters; bal numeric; q public.imap_investment_quotes; cur numeric;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000'; END IF;
  SELECT c.id INTO citizen FROM public.citizens c WHERE c.auth_user_id = auth.uid();
  SELECT * INTO e FROM public.imap_encounters x WHERE x.id = p_encounter_id AND x.citizen_id = citizen;
  IF e.id IS NULL OR e.status <> 'open' OR e.category <> 'financial' THEN
    RETURN jsonb_build_object('result', 'not_found');
  END IF;
  SELECT balance INTO bal FROM public.citizen_private WHERE citizen_id = citizen;
  SELECT * INTO q FROM public.imap_investment_quotes WHERE encounter_id = e.id;
  cur := public.imap_investment_stake(bal);
  RETURN jsonb_build_object('result', 'ok', 'payable', e.settlement = 'payable_v1',
    'eligible', q.quoted_stake IS NOT NULL AND cur IS NOT NULL,
    'quoted_stake', to_char(q.quoted_stake, 'FM999999990'),
    'stake', to_char(least(q.quoted_stake, cur), 'FM999999990'),
    'minimum_balance', '10',
    'outcomes', (SELECT jsonb_agg(jsonb_build_object('chance_bp', probability_bp, 'gross_multiplier', gross_multiplier) ORDER BY sort_order)
                   FROM public.imap_investment_outcomes),
    'note', 'You are never charged more than the quoted stake. Half-dollar returns round up or down with equal chance.');
END;
$$;

-- 9. Summary counts profitable settlements and avoidances as rewarded encounters.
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
        'encounters_paid', count(*) FILTER (WHERE l.kind = 'encounter' AND (l.status = 'paid' OR (l.status = 'settled' AND l.cash > l.debit))),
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

-- 10. Privileges.
REVOKE ALL ON FUNCTION
  public.imap_investment_profit_xp_key(numeric), public.imap_round_randomized(numeric, integer),
  public.imap_investment_stake(numeric), public.imap_investment_quotes_guard(),
  public.imap_investment_quote_on_insert(), public.imap_investment_quote_record(),
  public.imap_reward_settle_encounter(public.imap_encounters), public.imap_get_investment_quote(uuid),
  public.imap_get_reward_summary()
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.imap_get_reward_summary(), public.imap_get_investment_quote(uuid) TO authenticated;

COMMIT;
