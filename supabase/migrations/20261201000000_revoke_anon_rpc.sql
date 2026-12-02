-- =============================================================================
-- Migration: Revoke anon access to the analytics counter RPC
-- Date: 2026-12-01
--
-- increment_analytics() is SECURITY DEFINER and 20260906000001 granted EXECUTE
-- to anon/authenticated, so anyone holding the (public) publishable key could
-- call /rest/v1/rpc/increment_analytics directly and inflate the visit and
-- WhatsApp-order counters. The backend calls it as service_role, which keeps
-- access.
--
-- PREREQUISITE: SUPABASE_SERVICE_KEY on Render must be the service_role key.
-- If the backend still uses an anon key the model silently falls back to a
-- read-then-write UPDATE, which this migration does not affect, but writes only
-- work if permissive anon policies still exist - fix the key first.
-- =============================================================================

REVOKE EXECUTE ON FUNCTION public.increment_analytics(TEXT) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.increment_analytics(TEXT) FROM anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.increment_analytics(TEXT) TO service_role;

-- =============================================================================
-- END OF MIGRATION
-- =============================================================================
