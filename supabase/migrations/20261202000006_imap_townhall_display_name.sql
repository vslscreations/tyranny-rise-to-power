-- Keep the shared iMap catalog aligned with the approved player-facing landmark name.
BEGIN;

UPDATE public.imap_buildings
SET name = 'Presidential Tower'
WHERE key = 'townhall' AND name <> 'Presidential Tower';

COMMIT;