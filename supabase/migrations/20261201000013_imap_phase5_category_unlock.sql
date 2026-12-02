BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.imap_encounter_categories
      WHERE key IN ('financial', 'crime', 'social') AND enabled) THEN
    RAISE EXCEPTION 'Financial, crime, and social categories must be disabled before the Phase 5 activation gate changes.';
  END IF;
END;
$$;

ALTER TABLE public.imap_encounter_categories DROP CONSTRAINT imap_encounter_categories_phase3;
ALTER TABLE public.imap_encounter_categories ADD CONSTRAINT imap_encounter_categories_phase5
  CHECK (NOT enabled OR key IN ('trivia', 'moral', 'rare', 'moneytree', 'financial', 'crime'));

COMMIT;