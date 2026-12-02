-- Approved player-facing landmark name for the nightclub (internal key and destination unchanged).
BEGIN;

UPDATE public.imap_buildings
SET name = 'Club Tyranny'
WHERE key = 'nightclub' AND name <> 'Club Tyranny';

COMMIT;
