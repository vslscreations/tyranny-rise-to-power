BEGIN;

-- Internal state lives outside the public API schema. No publication or Realtime membership.
CREATE SCHEMA citizen_reputation;
REVOKE ALL ON SCHEMA citizen_reputation FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION citizen_reputation.classify(p_score integer) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path = '' AS $$
  SELECT CASE WHEN p_score >= 90 THEN 'Revered' WHEN p_score >= 75 THEN 'Honorable'
    WHEN p_score >= 60 THEN 'Respected' WHEN p_score >= 40 THEN 'Neutral'
    WHEN p_score >= 25 THEN 'Questionable' WHEN p_score >= 10 THEN 'Disgraced' ELSE 'Notorious' END;
$$;

CREATE TABLE citizen_reputation.accounts (
  citizen_id uuid PRIMARY KEY REFERENCES public.citizens(id) ON DELETE CASCADE,
  score smallint NOT NULL DEFAULT 50 CHECK (score BETWEEN 0 AND 100)
);
CREATE TABLE citizen_reputation.rules (
  event_type text PRIMARY KEY,
  points integer CHECK (points BETWEEN -100 AND 100 AND points <> 0)
);
-- NULL means inactive. There are no point values or gameplay producers enabled on rollout.
INSERT INTO citizen_reputation.rules(event_type) VALUES ('news_article_published'), ('public_answer_approved');

CREATE TABLE citizen_reputation.events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  citizen_id uuid NOT NULL REFERENCES citizen_reputation.accounts ON DELETE CASCADE,
  event_type text NOT NULL REFERENCES citizen_reputation.rules,
  source_id uuid NOT NULL,
  rule_points integer NOT NULL CHECK (rule_points BETWEEN -100 AND 100),
  score_before smallint NOT NULL CHECK (score_before BETWEEN 0 AND 100),
  score_after smallint NOT NULL CHECK (score_after = greatest(0, least(100, score_before + rule_points))),
  applied_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (event_type, source_id)
);
CREATE INDEX reputation_history_by_citizen ON citizen_reputation.events(citizen_id, id DESC);

CREATE TABLE citizen_reputation.admin_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_user_id uuid NOT NULL,
  operation text NOT NULL CHECK (operation IN ('configure','inspect')),
  subject text NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  previous_points integer,
  new_points integer,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE citizen_reputation.accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE citizen_reputation.rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE citizen_reputation.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE citizen_reputation.admin_audit ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION citizen_reputation.initialize_account() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO citizen_reputation.accounts(citizen_id) VALUES (NEW.id);
  RETURN NEW;
END;
$$;
CREATE TRIGGER initialize_citizen_reputation AFTER INSERT ON public.citizens
FOR EACH ROW EXECUTE FUNCTION citizen_reputation.initialize_account();
INSERT INTO citizen_reputation.accounts(citizen_id) SELECT id FROM public.citizens;

-- Internal settlement primitive. Only a reviewed database producer can reach this.
-- The citizen lock serializes distinct events; the unique source receipt protects retries.
CREATE FUNCTION citizen_reputation.settle(p_type text, p_source uuid, p_citizen uuid) RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  points_to_apply integer;
  before_value integer;
  after_value integer;
BEGIN
  SELECT points INTO STRICT points_to_apply FROM citizen_reputation.rules WHERE event_type = p_type FOR SHARE;
  IF points_to_apply IS NULL THEN RETURN; END IF;
  SELECT score INTO STRICT before_value FROM citizen_reputation.accounts WHERE citizen_id = p_citizen FOR UPDATE;
  after_value := greatest(0, least(100, before_value + points_to_apply));
  INSERT INTO citizen_reputation.events(citizen_id,event_type,source_id,rule_points,score_before,score_after)
    VALUES (p_citizen,p_type,p_source,points_to_apply,before_value,after_value)
    ON CONFLICT (event_type,source_id) DO NOTHING;
  IF FOUND THEN
    UPDATE citizen_reputation.accounts SET score = after_value WHERE citizen_id = p_citizen;
  END IF;
END;
$$;

-- Deliberately unattached in Phase 1. The source relation, actual publication transition
-- and credited author are checked here rather than accepted from an RPC payload.
CREATE FUNCTION citizen_reputation.on_news_publication() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_TABLE_SCHEMA <> 'public' OR TG_TABLE_NAME <> 'news_articles' OR TG_WHEN <> 'AFTER'
     OR TG_OP NOT IN ('INSERT','UPDATE') THEN RAISE EXCEPTION 'Invalid publication producer'; END IF;
  IF NEW.status IS DISTINCT FROM 'published' OR NEW.published_at IS NULL
     OR NEW.published_by_citizen_id IS NULL OR NEW.author_citizen_id IS NULL THEN RETURN NULL; END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'published' THEN RETURN NULL; END IF;
  PERFORM citizen_reputation.settle('news_article_published', NEW.id, NEW.author_citizen_id);
  RETURN NULL;
END;
$$;


-- A moderated top-level public question answer only. Match the feed's active
-- discussion, iMap exclusion and 2,000-row response limit. A root answer has
-- no rejected ancestor. No contribution content or moderation reason is copied.
CREATE FUNCTION citizen_reputation.on_public_answer_approval() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_TABLE_SCHEMA <> 'public' OR TG_TABLE_NAME <> 'moneytree_contributions'
     OR TG_WHEN <> 'AFTER' OR TG_OP <> 'UPDATE' THEN RAISE EXCEPTION 'Invalid approval producer'; END IF;
  IF OLD.moderation_state IS DISTINCT FROM 'pending' OR NEW.moderation_state IS DISTINCT FROM 'approved'
     OR NEW.contribution_type IS DISTINCT FROM 'question_answer' OR NEW.parent_contribution_id IS NOT NULL
     OR NEW.moderated_by_citizen_id IS NULL OR NEW.moderated_at IS NULL THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM public.moneytree_discussions d WHERE d.id = NEW.discussion_id
      AND d.is_active AND NOT d.imap_exclusive AND d.discussion_type = 'question' AND d.profession_gate IS NULL)
    AND NOT EXISTS (SELECT 1 FROM public.moneytree_contributions c WHERE c.discussion_id = NEW.discussion_id OFFSET 2000)
  THEN
    PERFORM citizen_reputation.settle('public_answer_approved', NEW.id, NEW.citizen_id);
  END IF;
  RETURN NULL;
END;
$$;

CREATE FUNCTION public.get_citizen_reputation_class(p_citizen_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT citizen_reputation.classify(a.score) FROM citizen_reputation.accounts a
  WHERE a.citizen_id = p_citizen_id
    AND EXISTS (SELECT 1 FROM public.citizens viewer WHERE viewer.auth_user_id = auth.uid());
$$;

CREATE FUNCTION citizen_reputation.require_owner() RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL OR public.is_owner_for_authenticated_user(auth.uid()) IS NOT TRUE THEN
    RAISE EXCEPTION 'Owner access required' USING ERRCODE = '42501';
  END IF;
END;
$$;
CREATE FUNCTION public.owner_get_reputation_rules() RETURNS TABLE(event_type text, points integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM citizen_reputation.require_owner();
  RETURN QUERY SELECT r.event_type, r.points FROM citizen_reputation.rules r ORDER BY r.event_type;
END;
$$;
CREATE FUNCTION public.owner_set_reputation_rule(p_type text, p_points integer, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE old_points integer;
BEGIN
  PERFORM citizen_reputation.require_owner();
  SELECT points INTO STRICT old_points FROM citizen_reputation.rules WHERE event_type = p_type FOR UPDATE;
  UPDATE citizen_reputation.rules SET points = p_points WHERE event_type = p_type;
  INSERT INTO citizen_reputation.admin_audit(actor_user_id,operation,subject,reason,previous_points,new_points)
    VALUES(auth.uid(),'configure',p_type,btrim(p_reason),old_points,p_points);
END;
$$;
CREATE FUNCTION public.owner_inspect_citizen_reputation(p_citizen_id uuid, p_reason text, p_before bigint DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE current_score integer; history jsonb;
BEGIN
  PERFORM citizen_reputation.require_owner();
  SELECT score INTO STRICT current_score FROM citizen_reputation.accounts WHERE citizen_id = p_citizen_id FOR SHARE;
  SELECT coalesce(jsonb_agg(to_jsonb(page) ORDER BY page.id DESC),'[]'::jsonb) INTO history
  FROM (SELECT id,event_type,source_id,applied_at,rule_points,score_before,score_after
    FROM citizen_reputation.events WHERE citizen_id = p_citizen_id AND (p_before IS NULL OR id < p_before)
    ORDER BY id DESC LIMIT 50) page;
  INSERT INTO citizen_reputation.admin_audit(actor_user_id,operation,subject,reason)
    VALUES(auth.uid(),'inspect',p_citizen_id::text,btrim(p_reason));
  RETURN jsonb_build_object('score',current_score,'classification',citizen_reputation.classify(current_score),'events',history);
END;
$$;

REVOKE ALL ON ALL TABLES IN SCHEMA citizen_reputation FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA citizen_reputation FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA citizen_reputation FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_citizen_reputation_class(uuid), public.owner_get_reputation_rules(),
  public.owner_set_reputation_rule(text,integer,text), public.owner_inspect_citizen_reputation(uuid,text,bigint)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_citizen_reputation_class(uuid), public.owner_get_reputation_rules(),
  public.owner_set_reputation_rule(text,integer,text), public.owner_inspect_citizen_reputation(uuid,text,bigint)
  TO authenticated;
COMMIT;
