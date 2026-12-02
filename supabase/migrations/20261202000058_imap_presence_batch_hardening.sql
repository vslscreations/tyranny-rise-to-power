-- Keep the approved 45s heartbeat / 135s expiry / 10s position cadence.
-- Bound fanout payloads and flush the oldest queued change even while someone keeps walking.
BEGIN;
CREATE INDEX imap_presence_sessions_expiry ON public.imap_presence_sessions(last_seen_at,citizen_id) WHERE ended_at IS NULL;
ALTER TABLE public.imap_presence_stats ADD COLUMN published_at timestamptz NOT NULL DEFAULT '-infinity';
CREATE OR REPLACE FUNCTION public.imap_presence_emit_count() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE stats public.imap_presence_stats;
BEGIN
 SELECT * INTO stats FROM public.imap_presence_stats WHERE singleton FOR UPDATE;
 IF stats.updated_at > stats.published_at AND stats.published_at <= now()-interval '10 seconds' THEN
  PERFORM realtime.send(jsonb_build_object('online_count',stats.online_count),'presence_count','imap-city:stats',true);
  UPDATE public.imap_presence_stats SET published_at=now() WHERE singleton;
 END IF;
END $$;
CREATE OR REPLACE FUNCTION public.imap_presence_queue(p_presence uuid,p_sector smallint,p_kind text,
 p_square smallint,p_version bigint) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
 INSERT INTO public.imap_presence_outbox(presence_id,sector,event_kind,current_square,version,last_seen_at,queued_at)
 VALUES(p_presence,p_sector,p_kind,p_square,p_version,clock_timestamp(),clock_timestamp())
 ON CONFLICT(presence_id,sector) DO UPDATE SET event_kind=EXCLUDED.event_kind,current_square=EXCLUDED.current_square,
 version=EXCLUDED.version,last_seen_at=EXCLUDED.last_seen_at
 WHERE EXCLUDED.version>=imap_presence_outbox.version
$$;
CREATE OR REPLACE FUNCTION public.imap_presence_flush_batches() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE sec smallint; items jsonb; n integer:=0;
BEGIN
 PERFORM public.imap_presence_emit_count();
 FOR sec IN 0..7 LOOP
  LOOP
   WITH candidates AS MATERIALIZED (
    SELECT o.presence_id,o.sector FROM public.imap_presence_outbox o
    WHERE o.sector=sec AND o.queued_at<=now()-interval '10 seconds'
    ORDER BY o.queued_at,o.presence_id LIMIT 200 FOR UPDATE SKIP LOCKED
   ), removed AS (
    DELETE FROM public.imap_presence_outbox o USING candidates c
    WHERE o.presence_id=c.presence_id AND o.sector=c.sector RETURNING o.*
   ) SELECT jsonb_agg(jsonb_build_object('kind',event_kind,'presence_id',presence_id,'square',current_square,
      'version',version,'last_seen_at',last_seen_at) ORDER BY presence_id) INTO items FROM removed;
   EXIT WHEN items IS NULL;
   PERFORM realtime.send(jsonb_build_object('sector',sec,'items',items),'presence_batch','imap-city:'||sec::text,true);
   n:=n+1;
   IF n>=40 THEN RETURN n; END IF;
  END LOOP;
 END LOOP;
 RETURN n;
END $$;
-- Refresh the same named jobs; no duplicate schedules. Also repairs deployments that
-- applied the pre-release presence migration with unsupported six-field cron syntax.
DO $$ BEGIN
 IF to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN
  PERFORM cron.schedule('imap-presence-flush','10 seconds','SELECT public.imap_presence_flush_batches()');
  PERFORM cron.schedule('imap-presence-expiry','30 seconds','SELECT public.imap_presence_sweep()');
 END IF;
END $$;
COMMIT;
