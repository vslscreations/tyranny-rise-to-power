// Shared setup for the iMap Phase 10 admin tests (PGlite unit tests and the real-PostgreSQL
// concurrency check). Uses the iMap walking test environment (roles, auth.uid(), citizens), the
// REAL owner check from migration 20261130000019 (extracted verbatim), the Phase 9 billboard
// migration and the Phase 10 admin core migration. Citizen A is the owner; B and C are not.
const fs = require('node:fs');
const path = require('node:path');
const h = require('./imap-walking-env.cjs');

const root = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const BILLBOARDS = 'supabase/migrations/20261202000030_imap_billboards.sql';
const ADMIN = 'supabase/migrations/20261202000040_imap_admin_core.sql';
const STORAGE = `CREATE SCHEMA storage;
  CREATE TABLE storage.buckets (id text PRIMARY KEY, name text NOT NULL, public boolean NOT NULL,
    file_size_limit bigint, allowed_mime_types text[]);
  CREATE TABLE storage.objects (bucket_id text NOT NULL, name text NOT NULL, owner_id text, metadata jsonb NOT NULL DEFAULT '{}',
    PRIMARY KEY (bucket_id, name));
  ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
  GRANT USAGE ON SCHEMA storage TO anon, authenticated, service_role;
  GRANT SELECT, INSERT, DELETE ON storage.objects TO authenticated;`;

function ownerCheckSql() {
  const src = read('supabase/migrations/20261130000019_voting_booth_polling.sql');
  const start = src.indexOf('CREATE OR REPLACE FUNCTION public.is_owner_for_authenticated_user');
  const endMarker = 'GRANT EXECUTE ON FUNCTION public.is_owner_for_authenticated_user(uuid) TO authenticated;';
  const end = src.indexOf(endMarker, start);
  if (start < 0 || end < 0) throw new Error('owner check not found in 20261130000019');
  return `CREATE TABLE IF NOT EXISTS public.moneytree_owners (citizen_id uuid PRIMARY KEY REFERENCES public.citizens(id) ON DELETE CASCADE);
    REVOKE ALL ON public.moneytree_owners FROM PUBLIC, anon, authenticated;
    ${src.slice(start, end + endMarker.length)}
    INSERT INTO public.moneytree_owners VALUES ('${h.IDS.A}');`;
}

function adminSchemaSql() {
  return [h.environmentSql(), ownerCheckSql(), read(BILLBOARDS), read(ADMIN), STORAGE];
}

module.exports = { adminSchemaSql, ownerCheckSql, IDS: h.IDS, BILLBOARDS, ADMIN, STORAGE };
