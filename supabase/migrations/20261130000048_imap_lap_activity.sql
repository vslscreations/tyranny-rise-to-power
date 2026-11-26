-- iMap — record completed laps in the owner activity feed (forward-only).
-- Requires: 20261130000047_imap_walking_engine.sql and 20261130000043_world_activity.sql
-- (public.capture_world_activity). Keep pending on any database without the activity journal.
--
-- One AFTER-row trigger using the existing journal contract, exactly like the other
-- audit_world_activity triggers. Individual steps are not recorded. No backfill.
-- No money or XP: the journal only writes to public.world_activity.
BEGIN;
CREATE TRIGGER audit_world_activity AFTER INSERT OR UPDATE OR DELETE ON public.imap_lap_completions
  FOR EACH ROW EXECUTE FUNCTION public.capture_world_activity('imap', 'iMap lap', 'walk_day,lap_number,reward_status', 'citizen_id');
COMMIT;
