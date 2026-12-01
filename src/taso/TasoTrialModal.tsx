'use client';

import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { HiXMark } from 'react-icons/hi2';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { useDataStore } from '@/hooks/useDataStore';
import { useTeamsQuery } from '@/hooks/useTeamQueries';
import { queryKeys } from '@/config/queryKeys';
import { todayIso } from '@/utils/todayIso';
import { tasoPreview, tasoSelectTeam, tasoStatus, tasoTeams, type TasoResult } from './tasoApi';
import { applyTasoImport, previewTasoImport, type TasoImportResult } from './applyImport';
import type { PlannedFixture, PlannedPlayer } from './importPlan';
import type { TasoErrorCode } from './types';

/**
 * "Taso-kokeilu" (Taso read trial): pick the club's Taso team, see what an
 * import would bring in, and import upcoming fixtures and players into one
 * MatchOps team. Only for accounts with the taso_trial flag (the home gear
 * sheet shows the entry; nobody else downloads this module).
 *
 * Nothing polls: each Taso read is one request on open or on a choice, kept
 * for a minute (Taso's own cache floor).
 */

const MINUTE = 60_000;
/** Taso answers are fresh for a minute; never refetched in the background. */
const tasoQueryOptions = { staleTime: MINUTE, gcTime: 5 * MINUTE, retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false } as const;

async function unwrap<T>(p: Promise<TasoResult<T>>): Promise<T> {
  const r = await p;
  if (!r.ok) throw new TasoTrialError(r.error);
  return r.data;
}

class TasoTrialError extends Error {
  constructor(public readonly code: TasoErrorCode) {
    super(code);
    this.name = 'TasoTrialError';
  }
}

function errorText(error: unknown, t: TFunction): string {
  const code = error instanceof TasoTrialError ? error.code : 'server_error';
  switch (code) {
    case 'not_configured':
      return t('tasoTrial.errors.notConfigured', 'No Taso key has been added to this account yet.');
    case 'not_enabled':
      return t('tasoTrial.errors.notEnabled', 'The Taso trial is not switched on for this account.');
    case 'taso_rejected_key':
      return t('tasoTrial.errors.rejectedKey', 'Taso did not accept the club key. Ask the club to check it.');
    case 'taso_unavailable':
      return t('tasoTrial.errors.unavailable', 'Taso could not be reached. Try again in a moment.');
    case 'rate_limited':
      return t('tasoTrial.errors.rateLimited', 'Too many requests. Try again in a minute.');
    case 'offline':
      return t('tasoTrial.errors.offline', 'A network connection is needed.');
    case 'unauthorized':
      return t('tasoTrial.errors.signIn', 'Sign in again to use the Taso trial.');
    default:
      return t('tasoTrial.errors.failed', 'Something went wrong. Try again.');
  }
}

const SELECT =
  'h-12 w-full rounded-[14px] border border-white/[0.08] bg-[#0b1222] px-3 text-[16px] text-ink focus:border-action/60 focus:outline-none disabled:opacity-50';
const SECTION_TITLE = 'mt-5 mb-2 px-1 text-xs font-semibold uppercase tracking-[0.09em] text-ink-3';

function playerTag(p: PlannedPlayer, t: TFunction): string {
  if (p.action === 'create') return t('tasoTrial.player.new', 'New');
  if (p.action === 'archived') return t('tasoTrial.player.archived', 'Archived - left as is');
  return p.inTeam ? t('tasoTrial.player.inTeam', 'In the team') : t('tasoTrial.player.addToTeam', 'Added to the team');
}

function fixtureTag(f: PlannedFixture, t: TFunction): string {
  switch (f.action) {
    case 'create':
      return t('tasoTrial.fixture.new', 'New game');
    case 'update':
      return t('tasoTrial.fixture.update', 'Details updated');
    case 'unchanged':
      return t('tasoTrial.fixture.unchanged', 'Already imported');
    default:
      if (f.reason === 'started') return t('tasoTrial.fixture.started', 'Game in use - not changed');
      if (f.reason === 'canceled') return t('tasoTrial.fixture.canceled', 'Cancelled');
      return t('tasoTrial.fixture.past', 'Played / past');
  }
}

export interface TasoTrialModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function TasoTrialModal({ isOpen, onClose }: TasoTrialModalProps) {
  const { t } = useTranslation();
  const { userId } = useDataStore();
  const queryClient = useQueryClient();
  const [teamId, setTeamId] = useState('');
  const [result, setResult] = useState<TasoImportResult | null>(null);
  const today = todayIso();

  useEscapeToClose(isOpen, onClose);
  useModalHardwareBack(isOpen, onClose);

  const statusQuery = useQuery({
    queryKey: ['tasoTrial', userId, 'status'],
    queryFn: () => unwrap(tasoStatus()),
    enabled: isOpen,
    ...tasoQueryOptions,
  });
  const configured = statusQuery.data?.configured === true;
  const tasoTeamId = statusQuery.data?.taso_team_id ?? null;

  const teamsQuery = useQuery({
    queryKey: ['tasoTrial', userId, 'teams'],
    queryFn: () => unwrap(tasoTeams()),
    enabled: isOpen && configured,
    ...tasoQueryOptions,
  });

  const previewQuery = useQuery({
    queryKey: ['tasoTrial', userId, 'preview', tasoTeamId],
    queryFn: () => unwrap(tasoPreview()),
    enabled: isOpen && configured && !!tasoTeamId,
    ...tasoQueryOptions,
  });

  const { data: allTeams = [] } = useTeamsQuery();
  const teams = useMemo(() => allTeams.filter((tm) => !tm.archived), [allTeams]);
  const team = teams.find((tm) => tm.id === teamId) ?? null;

  const planQuery = useQuery({
    queryKey: ['tasoTrial', userId, 'plan', teamId, previewQuery.dataUpdatedAt, today],
    queryFn: () => previewTasoImport(userId, team!, previewQuery.data!, today),
    enabled: isOpen && !!team && !!previewQuery.data,
    staleTime: 0,
    retry: false,
  });

  const selectTeam = useMutation({
    mutationFn: (id: string) => unwrap(tasoSelectTeam(id)),
    onSuccess: () => {
      setResult(null);
      return queryClient.invalidateQueries({ queryKey: ['tasoTrial', userId, 'status'] });
    },
  });

  const runImport = useMutation({
    mutationFn: () => applyTasoImport(userId, team!, previewQuery.data!, today),
    onSuccess: async (r) => {
      setResult(r);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [...queryKeys.savedGames, userId] }),
        queryClient.invalidateQueries({ queryKey: [...queryKeys.masterRoster, userId] }),
        // The whole teams prefix: rosters are keyed ['teams', teamId, 'roster', userId].
        queryClient.invalidateQueries({ queryKey: queryKeys.teams }),
        queryClient.invalidateQueries({ queryKey: ['tasoTrial', userId, 'plan'] }),
      ]);
    },
  });

  if (!isOpen) return null;

  const plan = planQuery.data;
  const nothingToDo = !!plan && plan.counts.gamesToCreate + plan.counts.gamesToUpdate + plan.counts.playersToAddToTeam === 0;
  const blockingError = statusQuery.error ?? teamsQuery.error;

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/70 sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="taso-trial-title"
        data-testid="taso-trial-modal"
        className="s1-sheet flex max-h-[92vh] w-full max-w-lg flex-col rounded-t-[28px] font-ui text-ink antialiased sm:rounded-[24px]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-5 pt-5">
          <h3 id="taso-trial-title" className="font-display text-[24px] font-extrabold leading-tight">
            {t('tasoTrial.title', 'Taso trial')}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close', 'Close')}
            className="flex h-11 w-11 items-center justify-center rounded-full text-ink-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
          >
            <HiXMark className="h-6 w-6" aria-hidden="true" />
          </button>
        </div>
        <div className="overflow-y-auto px-5 pb-[max(20px,env(safe-area-inset-bottom))]">
          <p className="mt-1 text-[14px] leading-snug text-ink-3">
            {t('tasoTrial.intro', 'Reads your team’s fixtures and players from Taso. Read-only: nothing is sent to Taso, and nothing in the app is deleted.')}
          </p>

          {statusQuery.isPending && <p className="mt-4 text-[15px] text-ink-2">{t('tasoTrial.loading', 'Loading…')}</p>}

          {blockingError && (
            <p role="alert" className="mt-4 text-[15px] text-red-300" data-testid="taso-trial-error">
              {errorText(blockingError, t)}
            </p>
          )}

          {statusQuery.data && !configured && (
            <p className="mt-4 text-[15px] text-ink-2" data-testid="taso-trial-not-configured">
              {t('tasoTrial.notConfigured', 'No Taso key has been added to this account yet. The key is added by the administrator; it is never shown in the app.')}
            </p>
          )}

          {configured && teamsQuery.data && (
            <>
              <p className={SECTION_TITLE}>{t('tasoTrial.tasoTeam', 'Team in Taso')}</p>
              <select
                className={SELECT}
                value={tasoTeamId ?? ''}
                disabled={selectTeam.isPending}
                onChange={(e) => e.target.value && selectTeam.mutate(e.target.value)}
                data-testid="taso-trial-taso-team"
                aria-label={t('tasoTrial.tasoTeam', 'Team in Taso')}
              >
                <option value="">{t('tasoTrial.pickTasoTeam', 'Choose the team…')}</option>
                {teamsQuery.data.teams.map((tt) => (
                  <option key={tt.taso_team_id} value={tt.taso_team_id}>
                    {tt.category_name ? `${tt.name} (${tt.category_name})` : tt.name}
                  </option>
                ))}
              </select>
              {selectTeam.error && <p role="alert" className="mt-2 text-[14px] text-red-300">{errorText(selectTeam.error, t)}</p>}

              <p className={SECTION_TITLE}>{t('tasoTrial.appTeam', 'Import into team')}</p>
              <select
                className={SELECT}
                value={teamId}
                onChange={(e) => {
                  setTeamId(e.target.value);
                  setResult(null);
                }}
                data-testid="taso-trial-app-team"
                aria-label={t('tasoTrial.appTeam', 'Import into team')}
              >
                <option value="">{t('tasoTrial.pickAppTeam', 'Choose a MatchOps team…')}</option>
                {teams.map((tm) => (
                  <option key={tm.id} value={tm.id}>
                    {tm.name}
                  </option>
                ))}
              </select>
            </>
          )}

          {tasoTeamId && previewQuery.isPending && configured && (
            <p className="mt-4 text-[15px] text-ink-2">{t('tasoTrial.loadingPreview', 'Reading Taso…')}</p>
          )}
          {previewQuery.error && (
            <p role="alert" className="mt-4 text-[15px] text-red-300">{errorText(previewQuery.error, t)}</p>
          )}

          {plan && (
            <div data-testid="taso-trial-preview">
              <p className={SECTION_TITLE}>
                {t('tasoTrial.fixturesTitle', 'Games ({{n}})', { n: plan.fixtures.length })}
              </p>
              <ul className="flex flex-col gap-1.5">
                {plan.fixtures.map((f) => (
                  <li key={f.fixture.taso_match_id} className="rounded-[14px] bg-surface-2 px-3 py-2 text-[14px]">
                    <span className="flex justify-between gap-2">
                      <span className="font-semibold text-ink">
                        {f.fixture.date}
                        {f.fixture.time ? ` ${f.fixture.time}` : ''} · {f.fixture.opponent}
                        {f.fixture.home_or_away === 'away' ? ` (${t('tasoTrial.away', 'away')})` : ''}
                      </span>
                      <span className="flex-shrink-0 text-ink-3">{fixtureTag(f, t)}</span>
                    </span>
                    <span className="block text-[13px] text-ink-3">
                      {[f.fixture.venue, f.fixture.group_name ?? f.fixture.competition_name].filter(Boolean).join(' · ')}
                      {f.fixture.score ? ` · ${f.fixture.score.ours}-${f.fixture.score.theirs}` : ''}
                    </span>
                  </li>
                ))}
              </ul>

              <p className={SECTION_TITLE}>
                {t('tasoTrial.playersTitle', 'Players ({{n}})', { n: plan.players.length })}
              </p>
              <ul className="flex flex-col gap-1">
                {plan.players.map((p) => (
                  <li key={p.taso.taso_player_id} className="flex justify-between gap-2 rounded-[12px] bg-surface-2 px-3 py-1.5 text-[14px]">
                    <span className="text-ink">
                      {p.jerseyNumber ? `#${p.jerseyNumber} ` : ''}
                      {p.name}
                    </span>
                    <span className="flex-shrink-0 text-ink-3">{playerTag(p, t)}</span>
                  </li>
                ))}
              </ul>

              <p className="mt-4 text-[14px] text-ink-2" data-testid="taso-trial-summary">
                {t('tasoTrial.summary', '{{games}} new games, {{updated}} updated, {{players}} new players, {{added}} added to the team.', {
                  games: plan.counts.gamesToCreate,
                  updated: plan.counts.gamesToUpdate,
                  players: plan.counts.playersToCreate,
                  added: plan.counts.playersToAddToTeam,
                })}
              </p>
              {result ? (
                <p role="status" className="mt-3 text-[15px] font-semibold text-action" data-testid="taso-trial-result">
                  {t('tasoTrial.done', 'Imported: {{games}} new games, {{updated}} updated, {{players}} new players.', {
                    games: result.gamesCreated,
                    updated: result.gamesUpdated,
                    players: result.playersCreated,
                  })}
                  {result.failed > 0 ? ` ${t('tasoTrial.someFailed', '{{count}} items could not be saved.', { count: result.failed })}` : ''}
                </p>
              ) : (
                <button
                  type="button"
                  onClick={() => runImport.mutate()}
                  disabled={runImport.isPending || nothingToDo}
                  className="s1-primary mt-4 h-12 w-full rounded-full text-[16px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                  data-testid="taso-trial-import"
                >
                  {nothingToDo ? t('tasoTrial.upToDate', 'Up to date') : t('tasoTrial.import', 'Import')}
                </button>
              )}
              {runImport.error && <p role="alert" className="mt-2 text-[14px] text-red-300">{errorText(runImport.error, t)}</p>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
