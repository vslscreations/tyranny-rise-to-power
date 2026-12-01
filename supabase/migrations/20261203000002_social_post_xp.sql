-- Enable the previously approved one-XP FakeBook reward in TEST-compatible
-- databases where 20261130000045 was not deployed. Keep this focused on
-- social posts; do not replay the unrelated activity bundle or alter the
-- existing five-XP MoneyTree rule.
BEGIN;

DO $preflight$
DECLARE
  configured_amount bigint;
BEGIN
  IF to_regclass('public.social_posts') IS NULL
     OR to_regclass('public.xp_activity_rules') IS NULL
     OR to_regprocedure('public.award_citizen_xp(uuid,text,text)') IS NULL THEN
    RAISE EXCEPTION 'Requires social_posts, approved XP rules, and the server-only XP award function';
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='social_posts' AND column_name='id' AND data_type='uuid'
     ) OR NOT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='social_posts' AND column_name='citizen_id' AND data_type='uuid'
     ) OR NOT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='social_posts' AND column_name='deleted_at'
     ) THEN
    RAISE EXCEPTION 'social_posts does not match the approved XP trigger contract';
  END IF;
  SELECT xp_amount INTO configured_amount
  FROM public.xp_activity_rules WHERE activity_key='social_post';
  IF FOUND AND configured_amount IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'Existing social_post XP amount differs from the approved one-XP value';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM pg_trigger t
    JOIN pg_proc p ON p.oid=t.tgfoid
    WHERE t.tgrelid='public.social_posts'::regclass
      AND NOT t.tgisinternal
      AND (t.tgname='social_posts_xp_after_insert' OR p.proname IN ('capture_activity_xp','award_social_post_xp'))
  ) THEN
    RAISE EXCEPTION 'A social-post XP trigger already exists; inspect it before applying this migration';
  END IF;
END;
$preflight$;

INSERT INTO public.xp_activity_rules(activity_key, xp_amount, enabled)
VALUES ('social_post', 1, true)
ON CONFLICT (activity_key) DO NOTHING;

CREATE FUNCTION public.award_social_post_xp() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.deleted_at IS NOT NULL THEN
    RETURN NEW;
  END IF;

  PERFORM 1 FROM public.xp_activity_rules
  WHERE activity_key='social_post' AND enabled
  FOR SHARE;
  IF FOUND THEN
    PERFORM public.award_citizen_xp(NEW.citizen_id, 'social_post', NEW.id::text);
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.award_social_post_xp() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER social_posts_xp_after_insert
AFTER INSERT ON public.social_posts
FOR EACH ROW EXECUTE FUNCTION public.award_social_post_xp();

COMMIT;
