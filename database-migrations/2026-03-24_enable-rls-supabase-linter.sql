-- =============================================================================
-- Supabase Security Linter: rls_disabled_in_public (0013)
-- =============================================================================
-- Historisch. Nicht nach neueren Migrationen erneut anwenden.
-- Für die PostGIS-Referenztabelle auf Supabase siehe Block 3.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Block 1 — geo_taxonomy_nodes (zuerst)
-- -----------------------------------------------------------------------------
BEGIN;

ALTER TABLE IF EXISTS public.geo_taxonomy_nodes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "geo_taxonomy_nodes_select_all" ON public.geo_taxonomy_nodes;
CREATE POLICY "geo_taxonomy_nodes_select_all" ON public.geo_taxonomy_nodes
  FOR SELECT
  USING (true);

COMMIT;

-- -----------------------------------------------------------------------------
-- Block 2 — item_similarity_vectors (keine SELECT-Policy = kein REST-Lesevollzugriff)
-- -----------------------------------------------------------------------------
BEGIN;

ALTER TABLE IF EXISTS public.item_similarity_vectors ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "item_similarity_vectors_select_authenticated" ON public.item_similarity_vectors;
DROP POLICY IF EXISTS "item_similarity_vectors_select_all" ON public.item_similarity_vectors;

COMMIT;

-- -----------------------------------------------------------------------------
-- Block 3 — spatial_ref_sys (PostGIS, Supabase Hosted)
-- -----------------------------------------------------------------------------
-- culoca: supabase_admin ist Eigentümer UND Grantor. Ein REVOKE als postgres
-- wirkt hier nicht. Keine Eigentümerwechsel oder DROP EXTENSION CASCADE.
-- PostGIS mit Supabase nach extensions verschieben, nach Prüfung der Abhängigkeiten,
-- Funktionssuchpfade und Geo-RPCs. Danach Karten und Umkreissuche testen.
-- https://supabase.com/kb/troubleshooting/security-advisor-flags-spatial_ref_sys-and-other-postgis-objects-in-the-public-schema-f9d408
-- SELECT has_table_privilege('anon','public.spatial_ref_sys','INSERT,UPDATE,DELETE,TRUNCATE');
-- SELECT extnamespace::regnamespace FROM pg_extension WHERE extname='postgis';

-- =============================================================================
-- Prüfen (einzeln ausführen): relrowsecurity = true → RLS an
-- =============================================================================
-- SELECT n.nspname AS schema, c.relname AS table, c.relrowsecurity AS rls_on
-- FROM pg_class c
-- JOIN pg_namespace n ON n.oid = c.relnamespace
-- WHERE n.nspname = 'public'
--   AND c.relname IN ('spatial_ref_sys', 'geo_taxonomy_nodes', 'item_similarity_vectors')
--   AND c.relkind = 'r';
