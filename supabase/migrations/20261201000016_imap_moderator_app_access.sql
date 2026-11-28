BEGIN;

CREATE OR REPLACE FUNCTION public.can_access_moderator_app()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.moneytree_moderators AS moderator
    JOIN public.citizens AS citizen ON citizen.id = moderator.citizen_id
    WHERE citizen.auth_user_id = auth.uid()
  );
$$;

ALTER FUNCTION public.can_access_moderator_app() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.can_access_moderator_app() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_access_moderator_app() TO authenticated;

COMMIT;