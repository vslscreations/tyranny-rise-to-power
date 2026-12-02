-- Live Events: authoritative cash leaderboard. No rewards or winner decisions.
BEGIN;
CREATE FUNCTION public.imap_live_cash_leaderboard(p_offset integer DEFAULT 0, p_limit integer DEFAULT 50)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE result jsonb;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
 IF p_offset IS NULL OR p_offset < 0 OR p_limit IS NULL OR p_limit < 1 OR p_limit > 100 THEN
   RAISE EXCEPTION 'Invalid page' USING ERRCODE='22023';
 END IF;
 WITH ranked AS MATERIALIZED (
   SELECT c.id AS citizen_id,c.public_name AS display_name,p.balance,
          rank() OVER (ORDER BY p.balance DESC) AS rank,
          c.auth_user_id = auth.uid() AS is_self
   FROM public.citizens c JOIN public.citizen_private p ON p.citizen_id=c.id
   WHERE p.balance IS NOT NULL AND NOT EXISTS (
     SELECT 1 FROM auth.users u WHERE u.id=c.auth_user_id
     AND lower(u.email)='vslsphoto@gmail.com'
   )
 ), page AS (
   SELECT * FROM ranked ORDER BY balance DESC,citizen_id OFFSET p_offset LIMIT p_limit
 )
 SELECT jsonb_build_object(
   'rows',coalesce((SELECT jsonb_agg(to_jsonb(page) ORDER BY balance DESC,citizen_id) FROM page),'[]'::jsonb),
   'total',(SELECT count(*) FROM ranked),
   'personal',(SELECT to_jsonb(r) FROM ranked r WHERE is_self LIMIT 1),
   'next_offset',CASE WHEN p_offset+p_limit < (SELECT count(*) FROM ranked) THEN p_offset+p_limit END
 ) INTO result;
 RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.imap_live_cash_leaderboard(integer,integer) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.imap_live_cash_leaderboard(integer,integer) TO authenticated;
CREATE INDEX IF NOT EXISTS imap_event_cash_ranking ON public.citizen_private (balance DESC,citizen_id);
COMMIT;
