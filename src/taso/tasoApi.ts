import logger from '@/utils/logger';
import type {
  TasoErrorCode,
  TasoPreviewPayload,
  TasoStatus,
  TasoTeamSummary,
  TasoTournamentPayload,
  TasoTournamentSummary,
} from './types';

/**
 * The app's side of the taso-sync Edge Function (Taso read trial). The club
 * key never comes here: the function holds it and answers with a minimal,
 * normalised payload or an error code.
 */

export type TasoResult<T> = { ok: true; data: T } | { ok: false; error: TasoErrorCode };

const KNOWN: readonly TasoErrorCode[] = [
  'method_not_allowed',
  'unauthorized',
  'not_enabled',
  'rate_limited',
  'bad_request',
  'not_configured',
  'no_team',
  'unknown_team',
  'unknown_tournament',
  'taso_rejected_key',
  'taso_unavailable',
  'server_error',
];

/** The function's error code when it answered non-2xx; 'offline' when it never answered. */
async function errorCodeFrom(error: unknown): Promise<TasoErrorCode> {
  const context = (error as { context?: unknown } | null)?.context;
  if (context && typeof (context as Response).json === 'function') {
    try {
      const body = (await (context as Response).json()) as { error?: unknown };
      if (typeof body?.error === 'string' && (KNOWN as readonly string[]).includes(body.error)) {
        return body.error as TasoErrorCode;
      }
      return 'server_error';
    } catch {
      return 'server_error';
    }
  }
  return 'offline';
}

async function invoke<T>(body: Record<string, unknown>): Promise<TasoResult<T>> {
  try {
    const { getSupabaseClient } = await import('@/datastore/supabase/client');
    const client = getSupabaseClient();
    const { data: sessionData } = await client.auth.getSession();
    const token = sessionData.session?.access_token;
    if (!token) return { ok: false, error: 'unauthorized' };
    const { data, error } = await client.functions.invoke('taso-sync', {
      body,
      headers: { Authorization: `Bearer ${token}` },
    });
    if (error) {
      const code = await errorCodeFrom(error);
      logger.debug('[taso] taso-sync answered with an error', { code });
      return { ok: false, error: code };
    }
    return { ok: true, data: data as T };
  } catch (error) {
    logger.debug('[taso] taso-sync could not be reached', { error });
    return { ok: false, error: 'offline' };
  }
}

export const tasoStatus = () => invoke<TasoStatus>({ action: 'status' });
export const tasoTeams = () => invoke<{ teams: TasoTeamSummary[] }>({ action: 'teams' });
export const tasoSelectTeam = (tasoTeamId: string) =>
  invoke<{ taso_team_id: string }>({ action: 'select_team', team_id: tasoTeamId });
export const tasoPreview = () => invoke<TasoPreviewPayload>({ action: 'preview' });
export const tasoTournaments = () => invoke<{ tournaments: TasoTournamentSummary[] }>({ action: 'tournaments' });
export const tasoTournamentPreview = (competitionId: string) =>
  invoke<TasoTournamentPayload>({ action: 'tournament_preview', competition_id: competitionId });
