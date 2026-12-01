/**
 * taso-sync Edge Function - entrypoint (Taso read trial, migration 069)
 *
 * Wires Supabase, fetch and CORS into the handler in taso.ts, where all the
 * request logic lives (and where the Jest contract tests exercise it). See
 * docs/10-analysis/taso-torneopal-api.md, 10.4.
 *
 * JWT verification: deploy with verify_jwt=false, like delete-account (the
 * gateway check does not support the asymmetric JWT signing keys); the handler
 * verifies the JWT itself through auth.getUser.
 *
 * Deploy to STAGING only while this is a trial:
 *   supabase functions deploy taso-sync --project-ref uncyxrffqrloypgjalzz --no-verify-jwt
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { getCorsHeaders } from '../_shared/cors.ts';
import { createHandler, createResponseCache, type TasoStore } from './taso.ts';

// One cache per function instance: Taso's own 1-minute floor, kept here too.
const cache = createResponseCache(() => Date.now());

function createStore(): TasoStore | null {
  const url = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceRoleKey) return null;
  const admin = createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  return {
    async getUserId(jwt) {
      const { data, error } = await admin.auth.getUser(jwt);
      return error || !data.user ? null : data.user.id;
    },
    async rateLimit(key, windowMs, max) {
      const { data, error } = await admin.rpc('check_rate_limit', {
        p_key: key,
        p_window_ms: windowMs,
        p_max_requests: max,
      });
      if (error) throw new Error('rate limit check failed');
      return data !== false;
    },
    async hasFeature(userId, feature) {
      const { data, error } = await admin
        .from('account_features')
        .select('feature')
        .eq('user_id', userId)
        .eq('feature', feature)
        .eq('enabled', true)
        .maybeSingle();
      if (error) throw new Error('feature check failed');
      return !!data;
    },
    async getKey(userId) {
      // taso_get_key is service-role only (069); the value never leaves this function.
      const { data, error } = await admin.rpc('taso_get_key', { p_user_id: userId });
      if (error) throw new Error('key lookup failed');
      return typeof data === 'string' && data !== '' ? data : null;
    },
    async getSelectedTeam(userId) {
      const { data, error } = await admin
        .from('taso_connections')
        .select('taso_team_id')
        .eq('user_id', userId)
        .maybeSingle();
      if (error) throw new Error('team lookup failed');
      return (data?.taso_team_id as string | null | undefined) ?? null;
    },
    async setSelectedTeam(userId, tasoTeamId) {
      const { error } = await admin
        .from('taso_connections')
        .update({ taso_team_id: tasoTeamId, updated_at: new Date().toISOString() })
        .eq('user_id', userId);
      if (error) throw new Error('team update failed');
    },
  };
}

const handle = createHandler({
  corsHeaders: getCorsHeaders,
  createStore,
  fetch: (input, init) => fetch(input, init),
  now: () => Date.now(),
  cache,
});

Deno.serve(async (req) => {
  const res = await handle(req);
  return new Response(res.body, { status: res.status, headers: res.headers });
});
