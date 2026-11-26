-- =====================================================================
-- iMap Phase 5B — XP / level-reward compatibility for databases that never received
-- 20261130000044..46 (the TEST project). Forward-only. Edits no earlier migration file.
--
-- On any database that already has the leveling system (production), this migration is a
-- complete no-op: every object is created only when public.citizen_xp is absent, and the
-- realtime balance policy only when it is missing.
--
-- What it installs (only what iMap rewards depend on):
--   * XP storage, the 100-XP linear curve, the idempotent XP ledger and award_citizen_xp()
--     (bodies identical to 0044/0045).
--   * Level-up cash ($100 per newly reached level from Level 2, once per level), paid by the
--     same deferred ledger trigger as 0045. A game notification is sent only where
--     public.emit_game_notification exists.
--   * The private balance realtime policy from 0041 (so the browser hears balance_changed).
-- What it deliberately does NOT install: the 12 activity XP rules and their triggers on
-- social/store/casino/MoneyTree tables (unrelated features; MoneyTree XP stays with Phase 4).
-- The citizen_private balance guard is extended by 20261201000001, not here.
-- =====================================================================
BEGIN;

DO $compat$
BEGIN
  IF to_regclass('public.citizen_xp') IS NOT NULL THEN
    RAISE NOTICE 'Leveling system already present; XP compatibility skipped.';
    RETURN;
  END IF;

  EXECUTE $s$
  CREATE FUNCTION public.valid_xp_thresholds(p_thresholds bigint[]) RETURNS boolean
  LANGUAGE sql IMMUTABLE SET search_path='' AS $f$
    SELECT coalesce(array_ndims(p_thresholds)=1 AND array_lower(p_thresholds,1)=1
      AND cardinality(p_thresholds) BETWEEN 1 AND 10000 AND p_thresholds[1]=0
      AND NOT EXISTS (
        SELECT 1 FROM unnest(p_thresholds) WITH ORDINALITY AS t(xp,n)
        WHERE xp IS NULL OR xp<0 OR (n>1 AND xp<=p_thresholds[(n-1)::integer])
      ),false);
  $f$;

  CREATE TABLE public.xp_level_config (
    singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
    thresholds bigint[] NOT NULL DEFAULT ARRAY[0::bigint] CHECK(public.valid_xp_thresholds(thresholds)),
    xp_per_level bigint CHECK(xp_per_level>0)
  );
  INSERT INTO public.xp_level_config(xp_per_level) VALUES (100);

  CREATE TABLE public.citizen_xp (
    citizen_id uuid PRIMARY KEY REFERENCES public.citizens(id) ON DELETE CASCADE,
    total_xp bigint NOT NULL DEFAULT 0 CHECK(total_xp>=0),
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE public.xp_activity_rules (
    activity_key text PRIMARY KEY CHECK(length(btrim(activity_key)) BETWEEN 1 AND 128 AND activity_key=btrim(activity_key)),
    xp_amount bigint CHECK(xp_amount>0),
    enabled boolean NOT NULL DEFAULT false,
    CHECK(NOT enabled OR xp_amount IS NOT NULL)
  );
  CREATE TABLE public.citizen_xp_ledger (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    citizen_id uuid NOT NULL REFERENCES public.citizens(id) ON DELETE CASCADE,
    activity_key text NOT NULL,
    event_key text NOT NULL CHECK(length(btrim(event_key)) BETWEEN 1 AND 255),
    amount bigint NOT NULL CHECK(amount>0),
    total_xp_after bigint NOT NULL CHECK(total_xp_after>=amount),
    level_before integer NOT NULL CHECK(level_before>=1),
    level_after integer NOT NULL CHECK(level_after>=level_before),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(citizen_id,activity_key,event_key)
  );
  CREATE TABLE public.xp_level_milestones (
    milestone_key text PRIMARY KEY CHECK(length(btrim(milestone_key)) BETWEEN 1 AND 128),
    required_level integer NOT NULL CHECK(required_level>=1),
    kind text NOT NULL CHECK(kind IN ('reward','feature_unlock')),
    enabled boolean NOT NULL DEFAULT false,
    definition jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(definition)='object')
  );
  INSERT INTO public.xp_level_milestones(milestone_key,required_level,kind,enabled,definition)
    VALUES('level_up_cash',2,'reward',true,'{"amount":100,"repeat":"each_level"}');
  CREATE TABLE public.citizen_level_rewards (
    citizen_id uuid NOT NULL REFERENCES public.citizens(id) ON DELETE CASCADE,
    level integer NOT NULL CHECK(level>=2),
    amount numeric(12,2) NOT NULL CHECK(amount>0),
    xp_event_id bigint NOT NULL REFERENCES public.citizen_xp_ledger(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(citizen_id,level)
  );

  ALTER TABLE public.xp_level_config ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.citizen_xp ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.xp_activity_rules ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.citizen_xp_ledger ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.xp_level_milestones ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.citizen_level_rewards ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON public.xp_level_config, public.citizen_xp, public.xp_activity_rules, public.citizen_xp_ledger,
    public.xp_level_milestones, public.citizen_level_rewards FROM PUBLIC,anon,authenticated,service_role;
  REVOKE ALL ON SEQUENCE public.citizen_xp_ledger_id_seq FROM PUBLIC,anon,authenticated,service_role;
  GRANT SELECT ON public.xp_level_config,public.citizen_xp,public.citizen_xp_ledger,public.citizen_level_rewards TO service_role;
  GRANT UPDATE(thresholds,xp_per_level) ON public.xp_level_config TO service_role;
  GRANT SELECT,INSERT,UPDATE,DELETE ON public.xp_activity_rules,public.xp_level_milestones TO service_role;
  REVOKE ALL ON FUNCTION public.valid_xp_thresholds(bigint[]) FROM PUBLIC,anon,authenticated;
  GRANT EXECUTE ON FUNCTION public.valid_xp_thresholds(bigint[]) TO service_role;

  CREATE FUNCTION public.initialize_citizen_xp() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
  BEGIN
    INSERT INTO public.citizen_xp(citizen_id) VALUES(NEW.id);
    RETURN NEW;
  END;
  $f$;
  REVOKE ALL ON FUNCTION public.initialize_citizen_xp() FROM PUBLIC,anon,authenticated,service_role;
  CREATE TRIGGER initialize_citizen_xp AFTER INSERT ON public.citizens
    FOR EACH ROW EXECUTE FUNCTION public.initialize_citizen_xp();
  INSERT INTO public.citizen_xp(citizen_id) SELECT id FROM public.citizens;

  CREATE FUNCTION public.citizen_level_state(p_citizen_id uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
  DECLARE total bigint; curve bigint[]; step bigint; current_level integer; floor_xp bigint; next_xp bigint; reward text;
  BEGIN
    SELECT total_xp INTO total FROM public.citizen_xp WHERE citizen_id=p_citizen_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Citizen XP record not found.' USING ERRCODE='P0002'; END IF;
    SELECT thresholds,xp_per_level INTO curve,step FROM public.xp_level_config WHERE singleton;
    IF curve IS NULL THEN RAISE EXCEPTION 'Level configuration unavailable.'; END IF;
    IF step IS NOT NULL THEN
      current_level:=(total/step+1)::integer;
      floor_xp:=(current_level::bigint-1)*step;next_xp:=current_level::bigint*step;
    ELSE
      SELECT max(n)::integer INTO current_level FROM unnest(curve) WITH ORDINALITY t(xp,n) WHERE xp<=total;
      floor_xp:=curve[current_level];next_xp:=curve[current_level+1];
    END IF;
    SELECT definition->>'amount' INTO reward FROM public.xp_level_milestones
      WHERE milestone_key='level_up_cash' AND enabled AND kind='reward' AND required_level<=current_level+1
        AND NOT EXISTS(SELECT 1 FROM public.citizen_level_rewards WHERE citizen_id=p_citizen_id AND level=current_level+1);
    RETURN jsonb_build_object('citizen_id',p_citizen_id,'level',current_level,'total_xp',total::text,'next_level_reward_amount',reward,
      'level_start_xp',floor_xp::text,'xp_into_level',(total-floor_xp)::text,
      'next_level',CASE WHEN next_xp IS NULL THEN NULL ELSE current_level+1 END,
      'next_level_xp',next_xp::text,'xp_for_next_level',(next_xp-floor_xp)::text,
      'xp_remaining',(next_xp-total)::text,
      'progress_percent',CASE WHEN next_xp IS NULL THEN 0 ELSE round((total-floor_xp)::numeric*100/(next_xp-floor_xp),2) END);
  END; $f$;
  REVOKE ALL ON FUNCTION public.citizen_level_state(uuid) FROM PUBLIC,anon,authenticated;
  GRANT EXECUTE ON FUNCTION public.citizen_level_state(uuid) TO service_role;

  CREATE FUNCTION public.get_my_level_progress() RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
  DECLARE citizen uuid;
  BEGIN
    SELECT id INTO citizen FROM public.citizens WHERE auth_user_id=auth.uid();
    IF citizen IS NULL THEN RAISE EXCEPTION 'A signed-in citizen is required.' USING ERRCODE='42501'; END IF;
    RETURN public.citizen_level_state(citizen);
  END;
  $f$;
  REVOKE ALL ON FUNCTION public.get_my_level_progress() FROM PUBLIC,anon,authenticated;
  GRANT EXECUTE ON FUNCTION public.get_my_level_progress() TO authenticated;

  CREATE FUNCTION public.award_citizen_xp(p_citizen_id uuid,p_activity_key text,p_event_key text) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
  DECLARE total bigint; amount bigint; before_level integer; after_level integer; entry public.citizen_xp_ledger;
  BEGIN
    IF p_activity_key IS NULL OR length(btrim(p_activity_key)) NOT BETWEEN 1 AND 128
      OR p_activity_key<>btrim(p_activity_key) OR p_event_key IS NULL
      OR length(btrim(p_event_key)) NOT BETWEEN 1 AND 255 OR p_event_key<>btrim(p_event_key) THEN
      RAISE EXCEPTION 'Valid activity and event keys are required.' USING ERRCODE='22023'; END IF;
    PERFORM 1 FROM public.citizen_private WHERE citizen_id=p_citizen_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Citizen account not found.' USING ERRCODE='P0002'; END IF;
    SELECT total_xp INTO total FROM public.citizen_xp WHERE citizen_id=p_citizen_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Citizen XP record not found.' USING ERRCODE='P0002'; END IF;
    SELECT * INTO entry FROM public.citizen_xp_ledger
      WHERE citizen_id=p_citizen_id AND activity_key=p_activity_key AND event_key=p_event_key;
    IF FOUND THEN RETURN jsonb_build_object('duplicate',true,'event_id',entry.id::text,
      'awarded_xp',entry.amount::text,'progress',public.citizen_level_state(p_citizen_id)); END IF;
    SELECT xp_amount INTO amount FROM public.xp_activity_rules WHERE activity_key=p_activity_key AND enabled FOR SHARE;
    IF amount IS NULL THEN RAISE EXCEPTION 'XP activity is not enabled.' USING ERRCODE='22023'; END IF;
    PERFORM 1 FROM public.xp_level_config WHERE singleton FOR SHARE;
    before_level:=(public.citizen_level_state(p_citizen_id)->>'level')::integer;
    UPDATE public.citizen_xp SET total_xp=total+amount,updated_at=now() WHERE citizen_id=p_citizen_id;
    after_level:=(public.citizen_level_state(p_citizen_id)->>'level')::integer;
    INSERT INTO public.citizen_xp_ledger(citizen_id,activity_key,event_key,amount,total_xp_after,level_before,level_after)
      VALUES(p_citizen_id,p_activity_key,p_event_key,amount,total+amount,before_level,after_level) RETURNING * INTO entry;
    RETURN jsonb_build_object('duplicate',false,'event_id',entry.id::text,'awarded_xp',amount::text,
      'progress',public.citizen_level_state(p_citizen_id));
  END; $f$;
  REVOKE ALL ON FUNCTION public.award_citizen_xp(uuid,text,text) FROM PUBLIC,anon,authenticated;
  GRANT EXECUTE ON FUNCTION public.award_citizen_xp(uuid,text,text) TO service_role;

  -- Identical to 0045 except that the notification is optional (TEST has no notification system).
  CREATE FUNCTION public.finish_citizen_xp_event() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
  DECLARE reward numeric(12,2); first_level integer; paid numeric; paid_levels integer;
    user_id uuid; previous_flag text;
  BEGIN
    IF NOT EXISTS(SELECT 1 FROM public.citizen_xp_ledger WHERE id=NEW.id) THEN RETURN NEW; END IF;
    paid:=0;paid_levels:=0;
    IF NEW.level_after>NEW.level_before THEN
      SELECT (definition->>'amount')::numeric,required_level INTO reward,first_level
        FROM public.xp_level_milestones WHERE milestone_key='level_up_cash' AND enabled AND kind='reward' FOR SHARE;
      IF FOUND THEN
        IF reward IS NULL OR reward<=0 THEN RAISE EXCEPTION 'Invalid level reward configuration.'; END IF;
        WITH granted AS (
          INSERT INTO public.citizen_level_rewards(citizen_id,level,amount,xp_event_id)
          SELECT NEW.citizen_id,n,reward,NEW.id FROM generate_series(greatest(2,first_level,NEW.level_before+1),NEW.level_after) n
          ON CONFLICT(citizen_id,level) DO NOTHING RETURNING amount
        ) SELECT coalesce(sum(amount),0),count(*) INTO paid,paid_levels FROM granted;
        IF paid>0 THEN
          previous_flag:=current_setting('app.level_reward_credit',true);
          PERFORM set_config('app.level_reward_credit','on',true);
          UPDATE public.citizen_private SET balance=balance+paid WHERE citizen_id=NEW.citizen_id;
          IF NOT FOUND THEN RAISE EXCEPTION 'Citizen account not found.'; END IF;
          PERFORM set_config('app.level_reward_credit',coalesce(previous_flag,'off'),true);
          IF to_regprocedure('public.emit_game_notification(uuid,text,text,text,text,uuid,text,uuid,jsonb)') IS NOT NULL THEN
            EXECUTE 'SELECT public.emit_game_notification($1,$2,$3,$4,$5,$6,$7)'
              USING NEW.citizen_id,'account','Level up: Level '||NEW.level_after,
                'You received $'||to_char(paid,'FM999999999990.00')||' for reaching '||paid_levels||
                CASE WHEN paid_levels=1 THEN ' new level.' ELSE ' new levels.' END,
                'mylife',NULL::uuid,'level-reward:'||NEW.id;
          END IF;
        END IF;
      END IF;
    END IF;
    SELECT auth_user_id INTO user_id FROM public.citizens WHERE id=NEW.citizen_id;
    IF user_id IS NOT NULL THEN
      PERFORM realtime.send(jsonb_build_object('balance_changed',paid>0),'xp_changed','citizen-balance:'||user_id::text,true);
    END IF;
    RETURN NEW;
  END; $f$;
  REVOKE ALL ON FUNCTION public.finish_citizen_xp_event() FROM PUBLIC,anon,authenticated,service_role;
  CREATE CONSTRAINT TRIGGER finish_citizen_xp_event AFTER INSERT ON public.citizen_xp_ledger
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.finish_citizen_xp_event();
  $s$;

  IF to_regprocedure('public.capture_world_activity()') IS NOT NULL THEN
    EXECUTE $s$
      CREATE TRIGGER audit_world_activity AFTER UPDATE ON public.citizen_xp FOR EACH ROW
        EXECUTE FUNCTION public.capture_world_activity('citizens','Citizen XP','total_xp','');
      CREATE TRIGGER audit_world_activity AFTER INSERT ON public.citizen_level_rewards
        FOR EACH ROW EXECUTE FUNCTION public.capture_world_activity('economy','Level-up reward','level,amount','');
    $s$;
  END IF;
END;
$compat$;

-- Private balance signal (0041): receive broadcasts only on your own citizen-balance topic.
DO $policy$
BEGIN
  IF to_regclass('realtime.messages') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM pg_policies WHERE schemaname = 'realtime' AND tablename = 'messages'
          AND policyname = 'citizen_receive_own_balance_signal') THEN
    EXECUTE $s$
      CREATE POLICY citizen_receive_own_balance_signal ON realtime.messages
      FOR SELECT TO authenticated
      USING (
        extension = 'broadcast'
        AND topic = 'citizen-balance:' || (SELECT auth.uid())::text
        AND (SELECT realtime.topic()) = 'citizen-balance:' || (SELECT auth.uid())::text
      );
    $s$;
  END IF;
END;
$policy$;

COMMIT;
