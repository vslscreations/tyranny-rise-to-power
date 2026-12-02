-- Register the Stock Exchange application in the iMap shared catalog.
-- The catalog building remains locked until its approved destination is configured.
-- This is additive only; it does not change building associations or navigation permissions.
BEGIN;

INSERT INTO public.imap_apps (key, name, availability, destination_allowed)
VALUES ('stockmarket', 'Stock Exchange', 'open', false)
ON CONFLICT (key) DO NOTHING;

COMMIT;
