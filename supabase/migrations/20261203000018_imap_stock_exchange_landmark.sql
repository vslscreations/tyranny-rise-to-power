-- Connect the existing Stock Exchange landmark to the existing Stock Exchange app (no new UI).
-- Same artwork, footprint and map cell; destination_allowed is unchanged (billboard navigation stays off).
UPDATE public.imap_buildings
   SET app_key = 'stockmarket', availability = 'open'
 WHERE key = 'stocks' AND app_key IS NULL AND availability = 'locked';
NOTIFY pgrst, 'reload schema';
