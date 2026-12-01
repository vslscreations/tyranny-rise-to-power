-- Basic Home is presented to players as "Basic Apartment".
-- Display text only: product_key 'basic_home', price, purchasability, requirements and every
-- ownership/inventory/purchase record are unchanged, so existing owners keep their property.
-- Historical receipt snapshots (store purchase item_name) are not rewritten; the client shows
-- them under the current name.
BEGIN;

UPDATE public.store_catalog
SET product_name = 'Basic Apartment',
    description = 'Coming soon. A basic apartment will be available after its price and purchase configuration are finalized.',
    updated_at = now()
WHERE product_key = 'basic_home'
  AND (product_name IS DISTINCT FROM 'Basic Apartment'
       OR description IS DISTINCT FROM 'Coming soon. A basic apartment will be available after its price and purchase configuration are finalized.');

COMMIT;
