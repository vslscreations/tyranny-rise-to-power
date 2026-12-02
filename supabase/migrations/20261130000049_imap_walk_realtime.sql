-- iMap — private realtime signal for walking sync across a citizen's tabs/devices (forward-only).
-- Requires: 20261130000047_imap_walking_engine.sql. Independent of the activity journal and of
-- the balance channel policy (20261130000041); grants nothing beyond this one topic.
--
-- Topic:   imap-walk:<auth user id>   (private broadcast channel)
-- Signal:  'walk_changed' with { version, walk_day } of THAT citizen only. Browsers re-read their
--          own state through imap_get_walk_state(); no walking data is readable through realtime.
BEGIN;

-- A signed-in user may receive broadcasts only on their own iMap topic.
CREATE POLICY imap_walk_receive_own_signal ON realtime.messages
FOR SELECT TO authenticated
USING (
  extension = 'broadcast'
  AND topic = 'imap-walk:' || (SELECT auth.uid())::text
  AND (SELECT realtime.topic()) = 'imap-walk:' || (SELECT auth.uid())::text
);

-- Fires inside the same transaction as each step or daily reset.
CREATE FUNCTION public.imap_broadcast_walk_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE recipient uuid;
BEGIN
  SELECT c.auth_user_id INTO recipient FROM public.citizens c WHERE c.id = NEW.citizen_id;
  IF recipient IS NOT NULL THEN
    PERFORM realtime.send(jsonb_build_object('version', NEW.version, 'walk_day', NEW.walk_day),
      'walk_changed', 'imap-walk:' || recipient::text, true);
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.imap_broadcast_walk_change() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER imap_walk_state_broadcast AFTER INSERT OR UPDATE ON public.imap_walk_state
  FOR EACH ROW EXECUTE FUNCTION public.imap_broadcast_walk_change();

COMMIT;
