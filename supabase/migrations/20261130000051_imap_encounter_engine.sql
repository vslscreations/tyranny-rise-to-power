-- =====================================================================
-- iMap Phase 3B — random encounter engine (backend only).
-- Requires 20261130000047_imap_walking_engine.sql. Compatible with 0048 (lap
-- activity feed) and 0049 (walk realtime), which it does not touch.
-- Forward-only. Edits no earlier migration file; replaces two 0047 functions:
--   imap_after_step  (the encounter hook: selection now happens here, inside the step transaction)
--   imap_take_step   (identical except that a replayed step returns its original encounter)
--
-- Approved rules (decision log #72–#73, D1–D13):
--   * 50% trigger chance per accepted step; category weights MoneyTree 15, Trivia 25, Moral 25,
--     Financial 15, Crime 10, Social 7, Rare 3 (basis points below). Never redistributed.
--   * A selected category that is disabled or has no eligible content → quiet step, logged (D1).
--   * One open encounter blocks walking (existing imap_walk_blocks) until resolved; it survives
--     refreshes, devices, sign-outs and midnight UTC; no skip/reroll/replace.
--   * Phase 3: only trivia, moral and rare may be enabled (D5, D6, D13; MoneyTree is Phase 4).
--   * Outcomes are SIMULATED and permanently ineligible for payment (D3). Nothing here touches
--     balances, XP, inventory, morality or reputation.
--   * Per-encounter cooldowns from assignment, keyed on the stable definition id so new versions
--     cannot bypass them (D2). Owner-only, audited cancellation (D8). 400-day retention (D9).
-- =====================================================================
BEGIN;

-- ---------------------------------------------------------------------
-- Settings and categories. Approved values are fixed by CHECK constraints:
-- changing them requires a new, reviewed migration.
-- ---------------------------------------------------------------------
CREATE TABLE public.imap_encounter_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  encounters_enabled boolean NOT NULL DEFAULT true,
  trigger_rate_bp integer NOT NULL DEFAULT 5000 CHECK (trigger_rate_bp = 5000),
  -- Development fixtures are selectable only where this is switched on explicitly (TEST).
  allow_fixture_content boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.imap_encounter_settings DEFAULT VALUES;

CREATE TABLE public.imap_encounter_categories (
  key text PRIMARY KEY,
  sort_order smallint NOT NULL UNIQUE,
  weight_bp integer NOT NULL,
  cooldown_days smallint,           -- per encounter, from assignment; NULL = governed elsewhere
  enabled boolean NOT NULL DEFAULT false,
  disabled_reason text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT imap_encounter_categories_approved CHECK ((key, sort_order, weight_bp, coalesce(cooldown_days, -1)) IN (
    ('moneytree', 1, 1500, -1),       -- -1 = NULL: MoneyTree eligibility rules (Phase 4)
    ('trivia',    2, 2500, 30),
    ('moral',     3, 2500, 7),
    ('financial', 4, 1500, 7),
    ('crime',     5, 1000, 3),
    ('social',    6,  700, -1),       -- -1 = NULL: one day per target citizen (Phase 7)
    ('rare',      7,  300, 30))),
  -- Phase 3 may enable only these; the others need their own phases first.
  CONSTRAINT imap_encounter_categories_phase3 CHECK (NOT enabled OR key IN ('trivia', 'moral', 'rare')),
  CONSTRAINT imap_encounter_categories_reason CHECK (enabled OR disabled_reason IS NOT NULL)
);
INSERT INTO public.imap_encounter_categories (key, sort_order, weight_bp, cooldown_days, enabled, disabled_reason) VALUES
  ('moneytree', 1, 1500, NULL, false, 'MoneyTree integration is Phase 4.'),
  ('trivia',    2, 2500, 30,   true,  NULL),
  ('moral',     3, 2500, 7,    true,  NULL),
  ('financial', 4, 1500, 7,    false, 'Disabled until real in-game settlement exists (D5).'),
  ('crime',     5, 1000, 3,    false, 'Disabled until Phase 5 (D6).'),
  ('social',    6,  700, NULL, false, 'Disabled until Phase 7 (D13).'),
  ('rare',      7,  300, 30,   true,  NULL);

-- The seven weights must always total 100.00%.
CREATE FUNCTION public.imap_encounter_categories_check_total() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF (SELECT coalesce(sum(weight_bp), 0) FROM public.imap_encounter_categories) <> 10000
     OR (SELECT count(*) FROM public.imap_encounter_categories) <> 7 THEN
    RAISE EXCEPTION 'Encounter category weights must total 10000 basis points across 7 categories.' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER imap_encounter_categories_total
  AFTER INSERT OR UPDATE OR DELETE ON public.imap_encounter_categories
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.imap_encounter_categories_check_total();

-- ---------------------------------------------------------------------
-- Content. A definition is the stable identity (cooldowns attach to it);
-- versions and their choices are immutable once published.
-- ---------------------------------------------------------------------
CREATE TABLE public.imap_encounter_definitions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL UNIQUE CHECK (key ~ '^[a-z0-9][a-z0-9_.-]{2,79}$'),
  category text NOT NULL REFERENCES public.imap_encounter_categories(key),
  -- fixture = development-only (key must start with "fixture."); approved = owner-approved content.
  content_status text NOT NULL CHECK (content_status IN ('fixture', 'draft', 'approved', 'retired')),
  enabled boolean NOT NULL DEFAULT false,
  selection_weight integer NOT NULL DEFAULT 1 CHECK (selection_weight BETWEEN 1 AND 1000),
  published_version integer,
  eligibility jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (eligibility = '{}'::jsonb), -- time-of-day etc. later (D7)
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT imap_encounter_definitions_fixture_key CHECK ((content_status = 'fixture') = (key LIKE 'fixture.%')),
  UNIQUE (id, category)
);

CREATE TABLE public.imap_encounter_versions (
  definition_id uuid NOT NULL REFERENCES public.imap_encounter_definitions(id) ON DELETE RESTRICT,
  version integer NOT NULL CHECK (version >= 1),
  kind text NOT NULL CHECK (kind IN ('trivia', 'choice')),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 120),
  body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,          -- set once, when first published; sealed afterwards
  PRIMARY KEY (definition_id, version)
);

-- Server-only outcome spec. Phase 3: simulated money/XP only (never payable).
CREATE FUNCTION public.imap_encounter_outcome_valid(o jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT jsonb_typeof(o) = 'object'
     AND NOT EXISTS (SELECT 1 FROM jsonb_object_keys(o) k WHERE k NOT IN ('simulated_money', 'simulated_xp'))
     AND (NOT o ? 'simulated_money' OR (jsonb_typeof(o -> 'simulated_money') = 'number'
          AND (o ->> 'simulated_money')::numeric = trunc((o ->> 'simulated_money')::numeric)
          AND abs((o ->> 'simulated_money')::numeric) <= 1000000))
     AND (NOT o ? 'simulated_xp' OR (jsonb_typeof(o -> 'simulated_xp') = 'number'
          AND (o ->> 'simulated_xp')::numeric = trunc((o ->> 'simulated_xp')::numeric)
          AND (o ->> 'simulated_xp')::numeric BETWEEN 0 AND 100000));
$$;

CREATE TABLE public.imap_encounter_choices (
  definition_id uuid NOT NULL,
  version integer NOT NULL,
  choice_key text NOT NULL CHECK (choice_key ~ '^[a-z0-9_]{1,32}$'),
  sort_order smallint NOT NULL CHECK (sort_order BETWEEN 1 AND 8),
  label text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 200),
  is_correct boolean,                 -- trivia answer key (server-only); NULL for other kinds
  result_text text NOT NULL CHECK (length(btrim(result_text)) BETWEEN 1 AND 1000),  -- hidden until committed
  outcome jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (public.imap_encounter_outcome_valid(outcome)),  -- hidden
  PRIMARY KEY (definition_id, version, choice_key),
  UNIQUE (definition_id, version, sort_order),
  FOREIGN KEY (definition_id, version) REFERENCES public.imap_encounter_versions(definition_id, version) ON DELETE RESTRICT
);

ALTER TABLE public.imap_encounter_definitions
  ADD CONSTRAINT imap_encounter_definitions_published_fk FOREIGN KEY (id, published_version)
  REFERENCES public.imap_encounter_versions(definition_id, version) DEFERRABLE INITIALLY DEFERRED;

-- A version is publishable when it has 2–8 choices and, for trivia, exactly one correct answer.
CREATE FUNCTION public.imap_encounter_version_valid(p_definition uuid, p_version integer) RETURNS boolean
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT count(*) BETWEEN 2 AND 8
     AND CASE v.kind
           WHEN 'trivia' THEN count(*) FILTER (WHERE c.is_correct) = 1 AND count(*) FILTER (WHERE c.is_correct IS NULL) = 0
           ELSE count(*) FILTER (WHERE c.is_correct IS NOT NULL) = 0 END
    FROM public.imap_encounter_versions v
    JOIN public.imap_encounter_choices c ON c.definition_id = v.definition_id AND c.version = v.version
   WHERE v.definition_id = p_definition AND v.version = p_version
   GROUP BY v.kind;
$$;

-- Publishing seals the version; fixture/non-fixture status can never change.
CREATE FUNCTION public.imap_encounter_definitions_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (OLD.content_status = 'fixture') <> (NEW.content_status = 'fixture') THEN
      RAISE EXCEPTION 'Fixture content can never become real content (or the reverse).' USING ERRCODE = '42501';
    END IF;
    IF NEW.id <> OLD.id OR NEW.key <> OLD.key OR NEW.category <> OLD.category THEN
      RAISE EXCEPTION 'An encounter''s identity, key and category are permanent.' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF NEW.published_version IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.published_version IS DISTINCT FROM OLD.published_version) THEN
    IF NOT coalesce(public.imap_encounter_version_valid(NEW.id, NEW.published_version), false) THEN
      RAISE EXCEPTION 'Version % of % is not publishable (2–8 choices; trivia needs exactly one correct answer).',
        NEW.published_version, NEW.key USING ERRCODE = '23514';
    END IF;
    UPDATE public.imap_encounter_versions SET published_at = now()
     WHERE definition_id = NEW.id AND version = NEW.published_version AND published_at IS NULL;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
CREATE TRIGGER imap_encounter_definitions_guard BEFORE INSERT OR UPDATE ON public.imap_encounter_definitions
  FOR EACH ROW EXECUTE FUNCTION public.imap_encounter_definitions_guard();

-- Versions: only published_at may change, once (NULL → value). Never deleted.
CREATE FUNCTION public.imap_encounter_versions_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Encounter versions are permanent.' USING ERRCODE = '42501';
  END IF;
  IF OLD.published_at IS NOT NULL OR NEW.published_at IS NULL
     OR (NEW.definition_id, NEW.version, NEW.kind, NEW.title, NEW.body, NEW.created_at)
        IS DISTINCT FROM (OLD.definition_id, OLD.version, OLD.kind, OLD.title, OLD.body, OLD.created_at) THEN
    RAISE EXCEPTION 'Encounter versions are immutable; create a new version instead.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER imap_encounter_versions_guard BEFORE UPDATE OR DELETE ON public.imap_encounter_versions
  FOR EACH ROW EXECUTE FUNCTION public.imap_encounter_versions_guard();

-- Choices: never updated or deleted; none added to a sealed (published) version.
CREATE FUNCTION public.imap_encounter_choices_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Encounter choices are immutable; create a new version instead.' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.imap_encounter_versions v
              WHERE v.definition_id = NEW.definition_id AND v.version = NEW.version AND v.published_at IS NOT NULL) THEN
    RAISE EXCEPTION 'This version is published and sealed; create a new version instead.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER imap_encounter_choices_guard BEFORE INSERT OR UPDATE OR DELETE ON public.imap_encounter_choices
  FOR EACH ROW EXECUTE FUNCTION public.imap_encounter_choices_guard();

-- ---------------------------------------------------------------------
-- Per-citizen encounters (assignment + resolution history). Copies of
-- walk_day/step_number keep them valid after step history is pruned (30 days).
-- ---------------------------------------------------------------------
CREATE TABLE public.imap_encounters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  citizen_id uuid NOT NULL REFERENCES public.citizens(id) ON DELETE CASCADE,
  definition_id uuid NOT NULL,
  version integer NOT NULL,
  category text NOT NULL,
  content_status text NOT NULL CHECK (content_status IN ('fixture', 'approved')),
  step_id bigint UNIQUE REFERENCES public.imap_walk_steps(id) ON DELETE SET NULL,
  walk_day date NOT NULL,
  step_number smallint NOT NULL CHECK (step_number BETWEEN 1 AND 80),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'cancelled')),
  presentation jsonb NOT NULL,        -- frozen public view (no answers, no outcomes)
  rolls jsonb NOT NULL,               -- audit of the random draws
  assigned_at timestamptz NOT NULL DEFAULT now(),
  resolve_request_id uuid,
  choice_key text,
  outcome jsonb,                      -- frozen result shown after resolution
  resolved_at timestamptz,
  cancel_reason text,
  -- D3: Phase 3 outcomes are simulated and can never be paid, retroactively or otherwise.
  settlement text NOT NULL DEFAULT 'simulated_never_payable' CHECK (settlement = 'simulated_never_payable'),
  FOREIGN KEY (definition_id, version) REFERENCES public.imap_encounter_versions(definition_id, version) ON DELETE RESTRICT,
  FOREIGN KEY (definition_id, category) REFERENCES public.imap_encounter_definitions(id, category),
  FOREIGN KEY (definition_id, version, choice_key) REFERENCES public.imap_encounter_choices(definition_id, version, choice_key),
  UNIQUE (citizen_id, walk_day, step_number),
  UNIQUE (citizen_id, resolve_request_id),
  CONSTRAINT imap_encounters_open CHECK ((status = 'open') = (resolved_at IS NULL)),
  CONSTRAINT imap_encounters_open_clean CHECK (status <> 'open' OR (resolve_request_id IS NULL AND choice_key IS NULL AND outcome IS NULL AND cancel_reason IS NULL)),
  CONSTRAINT imap_encounters_resolved CHECK (status <> 'resolved' OR (resolve_request_id IS NOT NULL AND choice_key IS NOT NULL AND outcome IS NOT NULL)),
  CONSTRAINT imap_encounters_cancelled CHECK (status <> 'cancelled' OR (cancel_reason IS NOT NULL AND choice_key IS NULL)),
  CHECK (resolved_at IS NULL OR resolved_at >= assigned_at)
);
CREATE UNIQUE INDEX imap_encounters_one_open ON public.imap_encounters (citizen_id) WHERE status = 'open';
CREATE INDEX imap_encounters_cooldown ON public.imap_encounters (citizen_id, definition_id, assigned_at DESC);
CREATE INDEX imap_encounters_retention ON public.imap_encounters (resolved_at) WHERE status <> 'open';

-- Steps whose roll selected a category that could not serve (D1). Never redistributed.
CREATE TABLE public.imap_encounter_quiet_steps (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  citizen_id uuid NOT NULL REFERENCES public.citizens(id) ON DELETE CASCADE,
  step_id bigint UNIQUE REFERENCES public.imap_walk_steps(id) ON DELETE SET NULL,
  walk_day date NOT NULL,
  step_number smallint NOT NULL CHECK (step_number BETWEEN 1 AND 80),
  category text NOT NULL REFERENCES public.imap_encounter_categories(key),
  reason text NOT NULL CHECK (reason IN ('category_disabled', 'pool_exhausted')),
  rolls jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (citizen_id, walk_day, step_number)
);
CREATE INDEX imap_encounter_quiet_steps_retention ON public.imap_encounter_quiet_steps (created_at);

-- Administrative actions (owner-only cancellation, D8). Kept permanently.
CREATE TABLE public.imap_encounter_admin_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id uuid NOT NULL UNIQUE,
  action text NOT NULL CHECK (action IN ('cancel_encounter')),
  encounter_id uuid REFERENCES public.imap_encounters(id) ON DELETE SET NULL,
  citizen_id uuid,
  actor text NOT NULL CHECK (length(btrim(actor)) BETWEEN 3 AND 200),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 5 AND 500),
  result text NOT NULL CHECK (result IN ('cancelled', 'not_open')),
  db_role text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- The existing walk block now points at its encounter.
ALTER TABLE public.imap_walk_blocks
  ADD CONSTRAINT imap_walk_blocks_encounter_fk FOREIGN KEY (reference_id)
  REFERENCES public.imap_encounters(id) ON DELETE CASCADE;

-- ---------------------------------------------------------------------
-- Access: deny-all tables (RLS on, no policies, no browser grants).
-- service_role may read for support; nothing else.
-- ---------------------------------------------------------------------
ALTER TABLE public.imap_encounter_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imap_encounter_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imap_encounter_definitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imap_encounter_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imap_encounter_choices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imap_encounters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imap_encounter_quiet_steps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imap_encounter_admin_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.imap_encounter_settings, public.imap_encounter_categories, public.imap_encounter_definitions,
  public.imap_encounter_versions, public.imap_encounter_choices, public.imap_encounters,
  public.imap_encounter_quiet_steps, public.imap_encounter_admin_audit FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.imap_encounter_quiet_steps_id_seq, public.imap_encounter_admin_audit_id_seq
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.imap_encounter_settings, public.imap_encounter_categories, public.imap_encounter_definitions,
  public.imap_encounter_versions, public.imap_encounter_choices, public.imap_encounters,
  public.imap_encounter_quiet_steps, public.imap_encounter_admin_audit TO service_role;

-- ---------------------------------------------------------------------
-- Randomness and selection helpers (internal; no browser execute rights).
-- ---------------------------------------------------------------------
-- Uniform integer in [0, n) from the server's CSPRNG (pgcrypto), by rejection sampling.
CREATE FUNCTION public.imap_encounter_roll(n integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SET search_path = '' AS $$
DECLARE r bigint; lim bigint;
BEGIN
  IF n IS NULL OR n < 1 THEN RAISE EXCEPTION 'Roll range must be positive.' USING ERRCODE = '22023'; END IF;
  lim := 4294967296 - (4294967296 % n);
  LOOP
    r := ('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint;
    EXIT WHEN r < lim;
  END LOOP;
  RETURN (r % n)::integer;
END;
$$;

-- Category for a roll in [0, 10000), by cumulative approved weight in sort order.
CREATE FUNCTION public.imap_encounter_category_for_roll(p_roll integer) RETURNS text
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT key FROM (
    SELECT key, sum(weight_bp) OVER (ORDER BY sort_order) AS upper_bound FROM public.imap_encounter_categories
  ) c WHERE p_roll < c.upper_bound ORDER BY c.upper_bound LIMIT 1;
$$;

-- Eligible encounters for one citizen in one category, with cumulative selection weights
-- (ordered by stable key so a roll maps to exactly one encounter).
CREATE FUNCTION public.imap_encounter_candidates(p_citizen uuid, p_category text, p_allow_fixture boolean, p_cooldown_days integer)
RETURNS TABLE (definition_id uuid, published_version integer, content_status text, upper_bound bigint)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT d.id, d.published_version, d.content_status, sum(d.selection_weight) OVER (ORDER BY d.key)
    FROM public.imap_encounter_definitions d
   WHERE d.category = p_category
     AND d.enabled
     AND d.published_version IS NOT NULL
     AND (d.content_status = 'approved' OR (d.content_status = 'fixture' AND p_allow_fixture))
     AND NOT EXISTS (
       SELECT 1 FROM public.imap_encounters e
        WHERE e.citizen_id = p_citizen AND e.definition_id = d.id
          AND e.assigned_at > now() - make_interval(days => coalesce(p_cooldown_days, 0)));
$$;

-- What the citizen may see. Before resolution: title, body and choice labels only.
CREATE FUNCTION public.imap_encounter_public(e public.imap_encounters) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE WHEN e.id IS NULL THEN NULL ELSE
    e.presentation || jsonb_build_object(
      'id', e.id, 'status', e.status, 'assigned_at', e.assigned_at,
      'walk_day', e.walk_day, 'step_number', e.step_number,
      'resolved_at', e.resolved_at,
      'choice_key', e.choice_key,
      'outcome', e.outcome,
      'cancelled', e.status = 'cancelled')
  END;
$$;

-- ---------------------------------------------------------------------
-- The encounter hook (replaces the 0047 placeholder). Called by imap_take_step for
-- every accepted ('moved') step, inside the same transaction, while that citizen's
-- imap_walk_state row is locked. Any error rolls back the whole step.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.imap_after_step(p_step_id bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  st public.imap_walk_steps;
  cfg public.imap_encounter_settings;
  cat public.imap_encounter_categories;
  r_trigger integer; r_category integer; r_item integer;
  total integer;
  pool_size integer;
  chosen uuid;
  chosen_version integer;
  chosen_status text;
  enc public.imap_encounters;
  v public.imap_encounter_versions;
  rolls jsonb;
BEGIN
  SELECT * INTO st FROM public.imap_walk_steps WHERE id = p_step_id;
  IF st.id IS NULL THEN RAISE EXCEPTION 'Step % not found.', p_step_id; END IF;
  SELECT * INTO cfg FROM public.imap_encounter_settings WHERE singleton;
  IF cfg.singleton IS NULL THEN RAISE EXCEPTION 'Encounter settings are missing.'; END IF;
  IF NOT cfg.encounters_enabled THEN RETURN NULL; END IF;

  -- 1. Exactly one trigger roll per accepted step.
  r_trigger := public.imap_encounter_roll(10000);
  IF r_trigger >= cfg.trigger_rate_bp THEN RETURN NULL; END IF;

  -- 2. Category by the full approved distribution (disabled categories included).
  r_category := public.imap_encounter_roll(10000);
  SELECT * INTO cat FROM public.imap_encounter_categories WHERE key = public.imap_encounter_category_for_roll(r_category);
  IF cat.key IS NULL THEN RAISE EXCEPTION 'Encounter categories are misconfigured.'; END IF;
  rolls := jsonb_build_object('trigger', r_trigger, 'category', r_category);

  IF NOT cat.enabled THEN
    INSERT INTO public.imap_encounter_quiet_steps (citizen_id, step_id, walk_day, step_number, category, reason, rolls)
    VALUES (st.citizen_id, st.id, st.walk_day, st.step_number, cat.key, 'category_disabled', rolls);
    RETURN NULL;
  END IF;

  -- 3. Eligible encounters in that category: enabled, published, allowed content, not on cooldown.
  SELECT max(c.upper_bound)::integer, count(*) INTO total, pool_size
    FROM public.imap_encounter_candidates(st.citizen_id, cat.key, cfg.allow_fixture_content, cat.cooldown_days) c;

  IF total IS NULL THEN
    INSERT INTO public.imap_encounter_quiet_steps (citizen_id, step_id, walk_day, step_number, category, reason, rolls)
    VALUES (st.citizen_id, st.id, st.walk_day, st.step_number, cat.key, 'pool_exhausted', rolls);
    RETURN NULL;
  END IF;

  -- 4. One encounter, weighted within the category.
  r_item := public.imap_encounter_roll(total);
  SELECT c.definition_id, c.published_version, c.content_status INTO chosen, chosen_version, chosen_status
    FROM public.imap_encounter_candidates(st.citizen_id, cat.key, cfg.allow_fixture_content, cat.cooldown_days) c
   WHERE r_item < c.upper_bound ORDER BY c.upper_bound LIMIT 1;
  rolls := rolls || jsonb_build_object('item', r_item, 'pool_weight', total, 'pool_size', pool_size);

  SELECT * INTO v FROM public.imap_encounter_versions WHERE definition_id = chosen AND version = chosen_version;
  enc.id := gen_random_uuid();
  INSERT INTO public.imap_encounters (id, citizen_id, definition_id, version, category, content_status, step_id,
                                      walk_day, step_number, presentation, rolls)
  VALUES (enc.id, st.citizen_id, chosen, chosen_version, cat.key, chosen_status, st.id, st.walk_day, st.step_number,
    jsonb_build_object(
      'category', cat.key, 'kind', v.kind, 'title', v.title, 'body', v.body,
      'simulated', true, 'fixture', chosen_status = 'fixture',
      -- Choice order is shuffled per encounter; labels only (no answers, no outcomes).
      'choices', (SELECT jsonb_agg(jsonb_build_object('key', c.choice_key, 'label', c.label)
                                   ORDER BY md5(enc.id::text || c.choice_key))
                    FROM public.imap_encounter_choices c
                   WHERE c.definition_id = chosen AND c.version = chosen_version)),
    rolls)
  RETURNING * INTO enc;

  -- 5. The existing walk block: walking stops until this encounter is resolved.
  INSERT INTO public.imap_walk_blocks (citizen_id, kind, reference_id, step_id)
  VALUES (st.citizen_id, 'encounter', enc.id, st.id);

  RETURN public.imap_encounter_public(enc);
END;
$$;

-- ---------------------------------------------------------------------
-- imap_take_step (replaces 0047). Byte-for-byte the 0047 body except the
-- replay branch, which now returns the original encounter of that step
-- (never a new roll).
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.imap_take_step(p_request_id uuid, p_expected_version bigint, p_expected_walk_day date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_user uuid := auth.uid();
  citizen uuid;
  cfg public.imap_walk_settings;
  s public.imap_walk_state;
  prior public.imap_walk_steps;
  st public.imap_walk_steps;
  today date := public.imap_walk_today();
  max_steps integer;
  new_steps integer;
  new_square integer;
  lap integer;
  encounter jsonb;
  outcome text;
  stale_reason text;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000'; END IF;
  IF p_request_id IS NULL OR p_expected_version IS NULL OR p_expected_walk_day IS NULL THEN
    RAISE EXCEPTION 'Request id, expected version and expected walk day are required.' USING ERRCODE = '22023';
  END IF;
  SELECT c.id INTO citizen FROM public.citizens c WHERE c.auth_user_id = v_user;
  IF citizen IS NULL THEN RAISE EXCEPTION 'Citizen profile not found.' USING ERRCODE = 'P0002'; END IF;

  -- Serialize every step for this citizen (tabs, devices, retries) on one row lock.
  -- Lock order for future rewards: imap_walk_state → citizen_private → citizen_xp.
  INSERT INTO public.imap_walk_state (citizen_id, walk_day) VALUES (citizen, today)
    ON CONFLICT (citizen_id) DO NOTHING;
  SELECT * INTO s FROM public.imap_walk_state WHERE citizen_id = citizen FOR UPDATE;

  -- A retry of a click that already moved (e.g. lost response) returns the original result.
  SELECT * INTO prior FROM public.imap_walk_steps WHERE citizen_id = citizen AND request_id = p_request_id;
  IF FOUND THEN
    RETURN jsonb_build_object('result', 'replayed', 'step', public.imap_walk_step_json(prior),
      'state', public.imap_walk_state_json(citizen),
      'encounter', (SELECT public.imap_encounter_public(e) FROM public.imap_encounters e WHERE e.step_id = prior.id));
  END IF;

  SELECT * INTO cfg FROM public.imap_walk_settings WHERE singleton FOR SHARE;
  max_steps := cfg.square_count * cfg.max_laps_per_day;

  stale_reason := CASE
    WHEN p_expected_walk_day <> today OR s.walk_day > today THEN 'day_changed'
    WHEN p_expected_version <> s.version THEN 'version_changed'
  END;
  outcome := CASE
    WHEN NOT cfg.walking_enabled THEN 'disabled'
    WHEN stale_reason IS NOT NULL THEN 'stale'
    WHEN EXISTS (SELECT 1 FROM public.imap_walk_blocks b WHERE b.citizen_id = citizen AND b.resolved_at IS NULL) THEN 'blocked'
  END;
  IF outcome IS NOT NULL THEN
    RETURN jsonb_build_object('result', outcome, 'stale_reason', CASE WHEN outcome = 'stale' THEN stale_reason END,
      'step', NULL, 'state', public.imap_walk_state_json(citizen), 'encounter', NULL);
  END IF;

  -- Midnight UTC reset: back to square 1 with a fresh allowance.
  IF s.walk_day < today THEN
    UPDATE public.imap_walk_state
       SET walk_day = today, steps_today = 0, current_square = 1, laps_today = 0,
           version = version + 1, updated_at = now()
     WHERE citizen_id = citizen RETURNING * INTO s;
  END IF;

  IF s.steps_today >= max_steps THEN
    RETURN jsonb_build_object('result', 'daily_limit', 'step', NULL, 'state', public.imap_walk_state_json(citizen), 'encounter', NULL);
  END IF;

  new_steps := s.steps_today + 1;
  new_square := (s.current_square % cfg.square_count) + 1;
  lap := CASE WHEN new_square = 1 THEN new_steps / cfg.square_count END;

  UPDATE public.imap_walk_state
     SET steps_today = new_steps, current_square = new_square, laps_today = new_steps / cfg.square_count,
         version = version + 1, last_step_at = now(), updated_at = now()
   WHERE citizen_id = citizen RETURNING * INTO s;

  INSERT INTO public.imap_walk_steps (citizen_id, request_id, walk_day, step_number, from_square, to_square, lap_completed, state_version)
  VALUES (citizen, p_request_id, today, new_steps, CASE WHEN new_square = 1 THEN cfg.square_count ELSE new_square - 1 END,
          new_square, lap, s.version)
  RETURNING * INTO st;

  IF lap IS NOT NULL THEN
    INSERT INTO public.imap_lap_completions (citizen_id, walk_day, lap_number, step_id, request_id)
    VALUES (citizen, today, lap, st.id, p_request_id);
  END IF;

  encounter := public.imap_after_step(st.id);

  -- Tell the citizen's other open tabs/devices to refresh (existing private channel).
  PERFORM realtime.send(jsonb_build_object('version', s.version), 'walk_changed',
    'citizen-balance:' || v_user::text, true);

  RETURN jsonb_build_object('result', 'moved', 'step', public.imap_walk_step_json(st),
    'state', public.imap_walk_state_json(citizen), 'encounter', encounter);
END;
$$;

-- ---------------------------------------------------------------------
-- Browser RPC: the citizen's open encounter (if any) and the latest finished one.
-- ---------------------------------------------------------------------
CREATE FUNCTION public.imap_get_encounter() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE citizen uuid; open_enc public.imap_encounters; last_enc public.imap_encounters;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000'; END IF;
  SELECT c.id INTO citizen FROM public.citizens c WHERE c.auth_user_id = auth.uid();
  IF citizen IS NULL THEN RAISE EXCEPTION 'Citizen profile not found.' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO open_enc FROM public.imap_encounters WHERE citizen_id = citizen AND status = 'open';
  SELECT * INTO last_enc FROM public.imap_encounters WHERE citizen_id = citizen AND status <> 'open'
   ORDER BY resolved_at DESC, id LIMIT 1;
  RETURN jsonb_build_object('open', public.imap_encounter_public(open_enc),
                            'last', public.imap_encounter_public(last_enc),
                            'server_now', now());
END;
$$;

-- ---------------------------------------------------------------------
-- Browser RPC: resolve the open encounter with one choice.
--   p_encounter_id  the encounter shown to the citizen
--   p_request_id    new UUID per submission; reuse it to retry the same submission
--   p_choice_key    one of the encounter's choice keys
-- Results: resolved | replayed | already_resolved | invalid_choice | not_found
-- Lock order matches imap_take_step: imap_walk_state → imap_encounters → imap_walk_blocks.
-- ---------------------------------------------------------------------
CREATE FUNCTION public.imap_resolve_encounter(p_encounter_id uuid, p_request_id uuid, p_choice_key text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_user uuid := auth.uid();
  citizen uuid;
  s public.imap_walk_state;
  e public.imap_encounters;
  ch public.imap_encounter_choices;
  v public.imap_encounter_versions;
  result_outcome jsonb;
  correct boolean;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000'; END IF;
  IF p_encounter_id IS NULL OR p_request_id IS NULL OR p_choice_key IS NULL THEN
    RAISE EXCEPTION 'Encounter id, request id and choice are required.' USING ERRCODE = '22023';
  END IF;
  SELECT c.id INTO citizen FROM public.citizens c WHERE c.auth_user_id = v_user;
  IF citizen IS NULL THEN RAISE EXCEPTION 'Citizen profile not found.' USING ERRCODE = 'P0002'; END IF;

  SELECT * INTO s FROM public.imap_walk_state WHERE citizen_id = citizen FOR UPDATE;
  IF s.citizen_id IS NULL THEN
    RETURN jsonb_build_object('result', 'not_found', 'encounter', NULL, 'state', public.imap_walk_state_json(citizen));
  END IF;

  -- A retry of a submission that already committed returns the original result.
  SELECT * INTO e FROM public.imap_encounters WHERE citizen_id = citizen AND resolve_request_id = p_request_id;
  IF e.id IS NOT NULL THEN
    IF e.id <> p_encounter_id THEN
      RAISE EXCEPTION 'This request id was already used for a different encounter.' USING ERRCODE = '22023';
    END IF;
    RETURN jsonb_build_object('result', 'replayed', 'encounter', public.imap_encounter_public(e),
                              'state', public.imap_walk_state_json(citizen));
  END IF;

  SELECT * INTO e FROM public.imap_encounters WHERE id = p_encounter_id AND citizen_id = citizen FOR UPDATE;
  IF e.id IS NULL THEN
    -- Never reveals whether the id belongs to someone else.
    RETURN jsonb_build_object('result', 'not_found', 'encounter', NULL, 'state', public.imap_walk_state_json(citizen));
  END IF;
  IF e.status <> 'open' THEN
    RETURN jsonb_build_object('result', 'already_resolved', 'encounter', public.imap_encounter_public(e),
                              'state', public.imap_walk_state_json(citizen));
  END IF;

  SELECT * INTO ch FROM public.imap_encounter_choices
   WHERE definition_id = e.definition_id AND version = e.version AND choice_key = p_choice_key;
  IF ch.choice_key IS NULL THEN
    RETURN jsonb_build_object('result', 'invalid_choice', 'encounter', public.imap_encounter_public(e),
                              'state', public.imap_walk_state_json(citizen));
  END IF;
  SELECT * INTO v FROM public.imap_encounter_versions WHERE definition_id = e.definition_id AND version = e.version;

  -- Outcome from the assigned (pinned) version only. Simulated, never payable (D3).
  correct := CASE WHEN v.kind = 'trivia' THEN ch.is_correct END;
  result_outcome := jsonb_build_object(
    'result_text', ch.result_text,
    'correct', correct,
    'simulated', true,
    'payable', false,
    'simulated_money', CASE WHEN v.kind = 'trivia' AND NOT correct THEN 0 ELSE coalesce((ch.outcome ->> 'simulated_money')::bigint, 0) END,
    'simulated_xp', CASE WHEN v.kind = 'trivia' AND NOT correct THEN 0 ELSE coalesce((ch.outcome ->> 'simulated_xp')::bigint, 0) END);

  UPDATE public.imap_encounters
     SET status = 'resolved', resolve_request_id = p_request_id, choice_key = ch.choice_key,
         outcome = result_outcome, resolved_at = now()
   WHERE id = e.id RETURNING * INTO e;
  UPDATE public.imap_walk_blocks SET resolved_at = now()
   WHERE citizen_id = citizen AND reference_id = e.id AND resolved_at IS NULL;
  -- Bumping the version tells other tabs/devices (0049 trigger) and makes older step requests stale.
  UPDATE public.imap_walk_state SET version = version + 1, updated_at = now() WHERE citizen_id = citizen;

  RETURN jsonb_build_object('result', 'resolved', 'encounter', public.imap_encounter_public(e),
                            'state', public.imap_walk_state_json(citizen));
END;
$$;

-- ---------------------------------------------------------------------
-- Owner-only cancellation of a broken or unresolvable encounter (D8).
-- Server-side only: executable by service_role (SQL editor / trusted backend), never by
-- browsers. A browser owner dashboard needs public.moneytree_owners (production 0018),
-- which TEST lacks; that wrapper is deferred. Unlocks walking with no reward and no
-- replacement. Idempotent by request id; always audited.
-- ---------------------------------------------------------------------
CREATE FUNCTION public.imap_admin_cancel_encounter(p_encounter_id uuid, p_actor text, p_reason text, p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  prior public.imap_encounter_admin_audit;
  e public.imap_encounters;
  outcome text;
BEGIN
  IF p_encounter_id IS NULL OR p_request_id IS NULL OR length(btrim(coalesce(p_actor, ''))) < 3
     OR length(btrim(coalesce(p_reason, ''))) < 5 THEN
    RAISE EXCEPTION 'Encounter id, request id, actor and a reason (5+ characters) are required.' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO prior FROM public.imap_encounter_admin_audit WHERE request_id = p_request_id;
  IF prior.id IS NOT NULL THEN
    RETURN jsonb_build_object('result', 'replayed', 'audit_id', prior.id, 'outcome', prior.result);
  END IF;

  SELECT * INTO e FROM public.imap_encounters WHERE id = p_encounter_id;
  IF e.id IS NULL THEN RAISE EXCEPTION 'Encounter not found.' USING ERRCODE = 'P0002'; END IF;
  PERFORM 1 FROM public.imap_walk_state WHERE citizen_id = e.citizen_id FOR UPDATE;
  SELECT * INTO e FROM public.imap_encounters WHERE id = p_encounter_id FOR UPDATE;

  IF e.status = 'open' THEN
    UPDATE public.imap_encounters SET status = 'cancelled', cancel_reason = btrim(p_reason), resolved_at = now()
     WHERE id = e.id;
    UPDATE public.imap_walk_blocks SET resolved_at = now() WHERE reference_id = e.id AND resolved_at IS NULL;
    UPDATE public.imap_walk_state SET version = version + 1, updated_at = now() WHERE citizen_id = e.citizen_id;
    outcome := 'cancelled';
  ELSE
    outcome := 'not_open';
  END IF;
  INSERT INTO public.imap_encounter_admin_audit (request_id, action, encounter_id, citizen_id, actor, reason, result, db_role)
  VALUES (p_request_id, 'cancel_encounter', e.id, e.citizen_id, btrim(p_actor), btrim(p_reason), outcome,
          coalesce(nullif(current_setting('role', true), 'none'), session_user))
  RETURNING * INTO prior;
  RETURN jsonb_build_object('result', outcome, 'audit_id', prior.id);
END;
$$;

-- ---------------------------------------------------------------------
-- Function privileges: browsers get exactly imap_get_encounter and
-- imap_resolve_encounter (plus the two 0047 walking RPCs, unchanged).
-- ---------------------------------------------------------------------
REVOKE ALL ON FUNCTION
  public.imap_encounter_categories_check_total(), public.imap_encounter_outcome_valid(jsonb),
  public.imap_encounter_version_valid(uuid, integer), public.imap_encounter_definitions_guard(),
  public.imap_encounter_versions_guard(), public.imap_encounter_choices_guard(),
  public.imap_encounter_roll(integer), public.imap_encounter_category_for_roll(integer),
  public.imap_encounter_candidates(uuid, text, boolean, integer),
  public.imap_encounter_public(public.imap_encounters), public.imap_after_step(bigint),
  public.imap_get_encounter(), public.imap_resolve_encounter(uuid, uuid, text),
  public.imap_admin_cancel_encounter(uuid, text, text, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.imap_take_step(uuid, bigint, date) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.imap_take_step(uuid, bigint, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.imap_get_encounter(), public.imap_resolve_encounter(uuid, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.imap_admin_cancel_encounter(uuid, text, text, uuid) TO service_role;

-- ---------------------------------------------------------------------
-- Retention (D9): finished encounters and quiet-step logs are kept 400 days.
-- Open encounters are never deleted; admin audit records are kept permanently.
-- The 0047 30-day step cleanup is unchanged (encounters keep walk_day/step_number).
-- ---------------------------------------------------------------------
SELECT cron.schedule('imap-encounters-retention', '41 3 * * *',
  $job$DELETE FROM public.imap_encounters WHERE status <> 'open' AND resolved_at < now() - interval '400 days';
DELETE FROM public.imap_encounter_quiet_steps WHERE created_at < now() - interval '400 days'$job$);

COMMIT;
