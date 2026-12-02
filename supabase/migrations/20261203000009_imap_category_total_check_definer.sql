-- Corrective: imap_encounter_categories_total (20261130000051) is a DEFERRABLE INITIALLY DEFERRED constraint
-- trigger. It fires at COMMIT, after the SECURITY DEFINER owner rules apply has returned, so it runs as the
-- API caller (authenticated). Production grants authenticated no access to imap_encounter_categories, so every
-- owner Game rules apply failed at commit with "permission denied for table imap_encounter_categories".
-- The check is read-only (it only validates the weight total and category count); running it as its owner
-- keeps the same validation for every writer. search_path is already pinned to ''.
BEGIN;

DO $pre$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.imap_encounter_categories_check_total()'::regprocedure)
       IS DISTINCT FROM '4b54f5fe2f04e6a6f3a98ab6a9e22e3a' THEN
    RAISE EXCEPTION 'imap_encounter_categories_check_total differs from 20261130000051; refusing to change it.';
  END IF;
  IF (SELECT proconfig FROM pg_proc WHERE oid = 'public.imap_encounter_categories_check_total()'::regprocedure)
       IS DISTINCT FROM ARRAY['search_path=""'] THEN
    RAISE EXCEPTION 'imap_encounter_categories_check_total search_path is not pinned; refusing to make it SECURITY DEFINER.';
  END IF;
END
$pre$;

ALTER FUNCTION public.imap_encounter_categories_check_total() OWNER TO postgres;
ALTER FUNCTION public.imap_encounter_categories_check_total() SECURITY DEFINER;
REVOKE ALL ON FUNCTION public.imap_encounter_categories_check_total() FROM PUBLIC, anon, authenticated;

COMMIT;
