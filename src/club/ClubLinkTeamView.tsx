'use client';

import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { HiXMark, HiOutlineExclamationTriangle, HiCheck, HiChevronLeft } from 'react-icons/hi2';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { useModalCloseVisible } from '@/styles/modalStyles';
import { useDataStore } from '@/hooks/useDataStore';
import { useSyncStatus } from '@/hooks/useSyncStatus';
import { queryKeys } from '@/config/queryKeys';
import { useClubAccess } from '@/club/useClubAccess';
import { exportFullBackup } from '@/utils/fullBackup';
import { isClubPaused } from '@/club/clubAccess';
import {
  applyLinkLocally,
  duplicateSelections,
  helsinkiToday,
  linkOwnTeam,
  loadAllClubTeamFixtures,
  loadClubTeamRoster,
  suggestGameMatches,
  suggestPlayerMatches,
  teamGames,
  type GameSuggestion,
  type LinkCounts,
  type LinkError,
  type LinkMode,
  type LinkRequest,
  type PlayerSuggestion,
  type TasoRosterPlayer,
} from '@/club/linkTeam';
import type { Club, ClubFixture, ClubTeam } from '@/types/club';
import type { Team } from '@/types';
import type { SavedGamesCollection } from '@/types/game';
import { formatClock } from '@/utils/localeFormat';

/**
 * "Liitä oma joukkue seuran joukkueeseen" (club-layer-plan.md 2.2 / 7.8),
 * behind the `club_layer` flag, offered in the Seura tab, never started
 * automatically:
 *   1. pick the club team and the own team that corresponds;
 *   2. choose "only from now on" or "also history";
 *   3. confirm player matches (name + shirt number suggestions);
 *   4. confirm game links (same date + opponent as a Taso fixture);
 *   5. the summary of what moves (from the server's dry run) with the
 *      warning "Seura näkee siirretyt tiedot. Siirtoa ei voi perua.";
 *   6. confirm: one RPC moves everything or nothing.
 */

const SECTION_TITLE = 'px-1 text-xs font-semibold uppercase tracking-[0.09em] text-ink-3';
const CARD = 's1-list';
const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action';

type Step = 'pick' | 'mode' | 'players' | 'games' | 'summary' | 'done';

interface Coached {
  team: ClubTeam;
  club: Club;
}

interface Source {
  roster: { id: string; name: string; nickname?: string; jerseyNumber?: string }[];
  games: SavedGamesCollection;
  taso: TasoRosterPlayer[];
  fixtures: ClubFixture[];
}

export function linkErrorText(error: LinkError, t: TFunction): string {
  switch (error) {
    case 'paused':
      return t('clubActions.errors.paused', 'The club is paused. Nothing can be changed until it is active again.');
    case 'already_linked':
      return t('clubLink.errors.alreadyLinked', 'This team is already linked to another club team.');
    case 'other_team_linked':
      return t('clubLink.errors.otherTeamLinked', 'You already have another team linked to this club team.');
    case 'bad_link':
      return t('clubLink.errors.badLink', 'A player or game match is no longer valid. Go back and check the matches.');
    case 'rate_limited':
      return t('clubActions.errors.rateLimited', 'Too many attempts. Try again later.');
    case 'offline':
      return t('clubActions.errors.offline', 'A network connection is needed.');
    case 'not_found':
      return t('clubActions.errors.notFound', 'Not found. It may have been removed.');
    default:
      return t('clubLink.errors.failed', 'Nothing was moved. Try again.');
  }
}

const tasoLabel = (p: TasoRosterPlayer) => `${[p.firstName, p.lastName].filter(Boolean).join(' ')}${p.shirtNumber ? ` #${p.shirtNumber}` : ''}`;

function dayLabel(date: string, locale: string): string {
  const d = new Date(`${date.slice(0, 10)}T12:00:00`);
  return Number.isNaN(d.getTime()) ? date : d.toLocaleDateString(locale, { day: 'numeric', month: 'numeric', year: 'numeric' });
}

function Choice({ selected, onSelect, title, body, testId }: { selected: boolean; onSelect: () => void; title: string; body?: string; testId: string }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      data-testid={testId}
      className={`flex w-full items-start gap-3 rounded-[16px] border px-4 py-3.5 text-left transition-colors ${
        selected ? 'border-action/70 bg-action/10' : 'border-white/[0.08] bg-surface-2/60'
      } ${FOCUS}`}
    >
      <span className={`mt-0.5 flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full border ${selected ? 'border-action bg-action text-canvas' : 'border-white/30'}`}>
        {selected && <HiCheck className="h-3.5 w-3.5" aria-hidden="true" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block break-words text-[16px] font-semibold leading-snug text-ink">{title}</span>
        {body && <span className="mt-0.5 block text-[14px] leading-snug text-ink-3">{body}</span>}
      </span>
    </button>
  );
}

function SummaryRow({ label, value, sub, testId }: { label: string; value: string | number; sub?: string; testId?: string }) {
  return (
    <li className="flex items-start gap-3 py-3" data-testid={testId}>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold text-ink">{label}</span>
        {sub && <span className="block text-[13px] leading-snug text-ink-3">{sub}</span>}
      </span>
      <span className="flex-shrink-0 font-display text-[22px] font-bold leading-none tabular-nums text-ink">{value}</span>
    </li>
  );
}

const ClubLinkTeamView: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { t, i18n } = useTranslation();
  const locale = i18n.language || 'fi';
  const showClose = useModalCloseVisible();
  const { userId, access } = useClubAccess();
  const { getStore, userId: storeUser } = useDataStore();
  const queryClient = useQueryClient();
  const { pendingCount } = useSyncStatus();
  // "Lataa kopio" (club-layer-plan.md section 13, requirement 3): an optional
  // copy of the coach's data on the device before the one-way move, in the
  // full-backup format (imports into any account). The server keeps its own
  // pre-move snapshot either way (migration 078).
  const [copyState, setCopyState] = useState<'idle' | 'busy' | 'done' | 'failed'>('idle');
  const downloadCopy = async () => {
    setCopyState('busy');
    try {
      await exportFullBackup(undefined, storeUser ?? userId ?? undefined, 'download');
      setCopyState('done');
    } catch {
      setCopyState('failed');
    }
  };

  const coached: Coached[] = useMemo(() => {
    if (!userId || !access) return [];
    const ids = new Set(access.teamAccess.filter((a) => a.userId === userId).map((a) => a.clubTeamId));
    return access.clubTeams.flatMap((team) => {
      const club = access.clubs.find((c) => c.id === team.clubId);
      return ids.has(team.id) && club ? [{ team, club }] : [];
    });
  }, [userId, access]);

  const [pickedClubTeamId, setClubTeamId] = useState<string | null>(null);
  const [teamId, setTeamId] = useState<string | null>(null);
  const [step, setStep] = useState<Step>('pick');
  const [mode, setMode] = useState<LinkMode | null>(null);
  // The coach's changes to the suggestions (reset when the team or the mode changes).
  const [playerEdits, setPlayerEdits] = useState<Record<string, string | null>>({});
  const [gameEdits, setGameEdits] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<LinkError | null>(null);
  const [done, setDone] = useState<{ counts: LinkCounts; localFailed: number } | null>(null);

  // One club team: chosen for the coach.
  const clubTeamId = pickedClubTeamId ?? (coached.length === 1 ? coached[0].team.id : null);
  const chosen = coached.find((c) => c.team.id === clubTeamId) ?? null;
  const paused = chosen ? isClubPaused(chosen.club) : false;

  const teamsQ = useQuery({
    queryKey: [...queryKeys.clubLinkSource, 'teams', storeUser],
    queryFn: async () => (await getStore()).getTeams(false),
    enabled: userId !== null,
  });
  const ownTeams: Team[] = useMemo(() => teamsQ.data ?? [], [teamsQ.data]);
  // A coach has at most one own team per club team (the server refuses a second).
  const alreadyLinked = chosen ? ownTeams.find((tm) => tm.clubTeamId === chosen.team.id) ?? null : null;
  const linkable = useMemo(
    () => (alreadyLinked ? [alreadyLinked] : ownTeams.filter((tm) => !tm.clubTeamId)),
    [alreadyLinked, ownTeams],
  );
  const team = linkable.find((tm) => tm.id === teamId) ?? null;

  const sourceQ = useQuery({
    queryKey: [...queryKeys.clubLinkSource, storeUser, teamId, clubTeamId],
    queryFn: async (): Promise<Source> => {
      const store = await getStore();
      const [roster, players, games, taso, fixtures] = await Promise.all([
        store.getTeamRoster(teamId as string),
        store.getPlayers(),
        store.getGames(),
        loadClubTeamRoster(clubTeamId as string),
        loadAllClubTeamFixtures(clubTeamId as string),
      ]);
      const byId = new Map(players.map((p) => [p.id, p]));
      return {
        roster: roster.map((tp) => {
          const p = byId.get(tp.id);
          return { id: tp.id, name: p?.name ?? tp.name, nickname: p?.nickname ?? tp.nickname, jerseyNumber: p?.jerseyNumber ?? tp.jerseyNumber };
        }),
        games,
        taso,
        fixtures,
      };
    },
    enabled: teamId !== null && clubTeamId !== null && step !== 'pick',
    gcTime: 0,
  });
  const source = sourceQ.data ?? null;

  const today = useMemo(() => helsinkiToday(), []);
  const playerSuggestions: PlayerSuggestion[] = useMemo(
    () => (source ? suggestPlayerMatches(source.roster, source.taso) : []),
    [source],
  );
  const gameSuggestions: GameSuggestion[] = useMemo(() => {
    if (!source || !teamId || !mode) return [];
    const taken = new Set(Object.values(source.games).flatMap((g) => (g?.tasoMatchId ? [g.tasoMatchId] : [])));
    return suggestGameMatches(teamGames(source.games, teamId), source.fixtures, mode, today, taken);
  }, [source, teamId, mode, today]);

  // Only strong suggestions are preselected; the coach's own choices win.
  const playerSel: Record<string, string | null> = useMemo(
    () => ({
      ...Object.fromEntries(playerSuggestions.map((s) => [s.playerId, s.confidence === 'strong' ? s.tasoPlayerId : null])),
      ...playerEdits,
    }),
    [playerSuggestions, playerEdits],
  );
  const gameSel: Record<string, boolean> = useMemo(
    () => ({ ...Object.fromEntries(gameSuggestions.map((s) => [s.gameId, s.confidence === 'strong'])), ...gameEdits }),
    [gameSuggestions, gameEdits],
  );
  const setPlayerSel = (playerId: string, tasoPlayerId: string | null) => setPlayerEdits((cur) => ({ ...cur, [playerId]: tasoPlayerId }));

  const duplicates = useMemo(() => duplicateSelections(playerSel), [playerSel]);
  const request: LinkRequest | null = useMemo(() => {
    if (!teamId || !clubTeamId || !mode) return null;
    return {
      teamId,
      clubTeamId,
      mode,
      playerLinks: Object.entries(playerSel).flatMap(([playerId, tasoPlayerId]) => (tasoPlayerId ? [{ playerId, tasoPlayerId }] : [])),
      gameLinks: gameSuggestions.filter((s) => gameSel[s.gameId]).map((s) => ({ gameId: s.gameId, tasoMatchId: s.tasoMatchId })),
    };
  }, [teamId, clubTeamId, mode, playerSel, gameSel, gameSuggestions]);

  // The summary is the server's dry run of exactly what will be sent.
  const dryQ = useQuery({
    queryKey: [...queryKeys.clubLinkSource, 'summary', storeUser, JSON.stringify(request)],
    queryFn: () => linkOwnTeam(request as LinkRequest, true),
    enabled: step === 'summary' && request !== null,
    gcTime: 0,
    staleTime: 0,
  });
  const summary: { status: 'loading' | 'ready' | 'error'; counts?: LinkCounts; error?: LinkError } = !dryQ.data
    ? { status: 'loading' }
    : dryQ.data.ok
      ? { status: 'ready', counts: dryQ.data.counts }
      : { status: 'error', error: dryQ.data.error };

  const order: Step[] = ['pick', 'mode', 'players', 'games', 'summary'];
  const back = () => {
    setError(null);
    const i = order.indexOf(step);
    if (step === 'done' || i <= 0) onClose();
    else setStep(order[i - 1]);
  };
  useEscapeToClose(true, back);
  useModalHardwareBack(true, onClose);

  const confirm = async () => {
    if (!request || busy) return;
    setBusy(true);
    setError(null);
    const r = await linkOwnTeam(request, false);
    if (!r.ok) {
      setBusy(false);
      setError(r.error);
      return;
    }
    // A game the club team already has stays the coach's own: no Taso link here either.
    const conflicts = new Set(r.counts.conflictGameIds);
    const local = await applyLinkLocally(
      await getStore(),
      request.teamId,
      request.clubTeamId,
      request.gameLinks.filter((l) => !conflicts.has(l.gameId)),
    );
    setBusy(false);
    setDone({ counts: r.counts, localFailed: local.failed });
    setStep('done');
    await Promise.all([
      ...[queryKeys.teams, queryKeys.savedGames, queryKeys.clubFixtures, queryKeys.clubEvents].map((queryKey) =>
        queryClient.invalidateQueries({ queryKey }),
      ),
      // Stale, not refetched now: the summary's dry run is not asked for again.
      queryClient.invalidateQueries({ queryKey: queryKeys.clubLinkSource, refetchType: 'none' }),
    ]);
  };

  const fixtureById = useMemo(() => new Map((source?.fixtures ?? []).map((f) => [f.tasoMatchId, f])), [source]);
  const tasoById = useMemo(() => new Map((source?.taso ?? []).map((p) => [p.tasoPlayerId, p])), [source]);

  const nextDisabled =
    step === 'pick' ? !team || !chosen || paused :
    step === 'mode' ? !mode :
    step === 'players' ? duplicates.size > 0 || !source :
    step === 'games' ? !source : false;

  const stepTitle: Record<Step, string> = {
    pick: t('clubLink.stepPick', 'Which team?'),
    mode: t('clubLink.stepMode', 'What moves?'),
    players: t('clubLink.stepPlayers', 'Players'),
    games: t('clubLink.stepGames', 'Games'),
    summary: t('clubLink.stepSummary', 'Summary'),
    done: t('clubLink.stepDone', 'Done'),
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="club-link-title"
      data-testid="club-link-view"
      className="s1-canvas fixed inset-0 z-[60] overflow-y-auto font-ui text-ink antialiased"
      style={{ paddingTop: 'max(14px, env(safe-area-inset-top))', paddingBottom: 'max(24px, env(safe-area-inset-bottom))' }}
    >
      <div className="mx-auto flex w-full max-w-[720px] flex-col gap-4 px-4 sm:px-7">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-ink-3">
              {step === 'done' ? t('clubLink.eyebrow', 'Club') : t('clubLink.stepOf', 'Step {{n}} of 5', { n: order.indexOf(step) + 1 })}
            </p>
            <h2 id="club-link-title" className="break-words font-display text-[clamp(28px,6vw,36px)] font-extrabold leading-none">
              {t('clubLink.title', 'Link your own team to the club team')}
            </h2>
            <p className="mt-1.5 text-[15px] font-semibold text-ink-2" data-testid="club-link-step">{stepTitle[step]}</p>
          </div>
          {showClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={t('common.close', 'Close')}
              data-testid="club-link-close"
              className={`flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full border border-white/10 bg-surface-2 text-ink ${FOCUS}`}
            >
              <HiXMark className="h-5 w-5" aria-hidden="true" />
            </button>
          )}
        </div>

        {step === 'pick' && (
          <>
            <p className="px-1 text-[15px] leading-snug text-ink-2">
              {t('clubLink.intro', 'Nothing moves until you confirm. Teams you do not link stay private.')}
            </p>
            {coached.length === 0 ? (
              <p className={`${CARD} px-4 py-4 text-[15px] text-ink-3`}>{t('clubLink.noClubTeams', 'You do not coach a club team yet.')}</p>
            ) : (
              <>
                {coached.length > 1 && (
                  <section className="flex flex-col gap-2" role="radiogroup" aria-label={t('clubLink.clubTeamLabel', 'Club team')}>
                    <h3 className={SECTION_TITLE}>{t('clubLink.clubTeamLabel', 'Club team')}</h3>
                    {coached.map((c) => (
                      <Choice
                        key={c.team.id}
                        selected={clubTeamId === c.team.id}
                        onSelect={() => {
                          setClubTeamId(c.team.id);
                          setTeamId(null);
                          setPlayerEdits({});
                          setGameEdits({});
                        }}
                        title={c.team.name}
                        body={c.club.name}
                        testId="club-link-club-team"
                      />
                    ))}
                  </section>
                )}
                {chosen && (
                  <section className="flex flex-col gap-2" role="radiogroup" aria-label={t('clubLink.ownTeamLabel', 'Your team')}>
                    <h3 className={SECTION_TITLE}>
                      {t('clubLink.ownTeamFor', 'Your team for {{team}} ({{club}})', { team: chosen.team.name, club: chosen.club.name })}
                    </h3>
                    {paused && (
                      <p className="px-1 text-[14px] text-ink-2" role="status">
                        {t('clubLink.paused', 'The club is paused: teams cannot be linked for now.')}
                      </p>
                    )}
                    {alreadyLinked && (
                      <p className="px-1 text-[14px] leading-snug text-ink-3">
                        {t('clubLink.alreadyLinkedNote', 'This team is already linked. You can still move its history.')}
                      </p>
                    )}
                    {teamsQ.isError ? (
                      <p role="alert" className="px-1 text-[14px] text-red-300">{t('clubLink.loadFailed', "Couldn't load your data. Try again.")}</p>
                    ) : linkable.length === 0 ? (
                      <p className={`${CARD} px-4 py-4 text-[15px] text-ink-3`}>{t('clubLink.noOwnTeams', 'You have no own team to link.')}</p>
                    ) : (
                      linkable.map((tm) => (
                        <Choice
                          key={tm.id}
                          selected={teamId === tm.id}
                          onSelect={() => {
                            setTeamId(tm.id);
                            setPlayerEdits({});
                            setGameEdits({});
                          }}
                          title={tm.name}
                          testId="club-link-own-team"
                        />
                      ))
                    )}
                  </section>
                )}
              </>
            )}
          </>
        )}

        {step === 'mode' && (
          <section className="flex flex-col gap-2" role="radiogroup" aria-label={stepTitle.mode}>
            <Choice
              selected={mode === 'forward'}
              onSelect={() => {
                setMode('forward');
                setGameEdits({});
              }}
              title={t('clubLink.modeForward', 'Only from now on')}
              body={t('clubLink.modeForwardBody', 'The team, its players and its upcoming games and practices move to the club. Older games, plans and reports stay yours.')}
              testId="club-link-mode-forward"
            />
            <Choice
              selected={mode === 'history'}
              onSelect={() => {
                setMode('history');
                setGameEdits({});
              }}
              title={t('clubLink.modeHistory', 'Also history')}
              body={t('clubLink.modeHistoryBody', 'Also the old games, plans, practices and reports move. The club owns them from then on: if you stop coaching the team, they stay with the club.')}
              testId="club-link-mode-history"
            />
          </section>
        )}

        {(step === 'players' || step === 'games') && !source && (
          sourceQ.isError ? (
            <p role="alert" className="px-1 text-[14px] text-red-300">{t('clubLink.loadFailed', "Couldn't load your data. Try again.")}</p>
          ) : (
            <p role="status" className="px-1 text-[15px] text-ink-3">{t('clubAdmin.loading', 'Loading…')}</p>
          )
        )}

        {step === 'players' && source && (
          <section className="flex flex-col gap-2.5">
            <p className="px-1 text-[15px] leading-snug text-ink-2">
              {source.taso.length === 0
                ? t('clubLink.noTasoRoster', 'The club team has no Taso player list yet. Your players move as they are.')
                : t('clubLink.playersIntro', 'Match your players to the club team\'s Taso players. Suggestions use name and shirt number; check them.')}
            </p>
            {source.roster.length === 0 ? (
              <p className={`${CARD} px-4 py-4 text-[15px] text-ink-3`}>{t('clubLink.noRoster', 'The team has no players.')}</p>
            ) : (
              <ul className={`${CARD} flex flex-col divide-y divide-hairline px-4`}>
                {source.roster.map((p) => {
                  const s = playerSuggestions.find((x) => x.playerId === p.id);
                  const sel = playerSel[p.id] ?? null;
                  const dup = sel !== null && duplicates.has(sel);
                  const suggested = s?.tasoPlayerId ? tasoById.get(s.tasoPlayerId) : undefined;
                  return (
                    <li key={p.id} className="flex flex-col gap-1.5 py-3" data-testid="club-link-player">
                      <div className="flex items-center gap-3">
                        <span className="min-w-0 flex-1 break-words text-[16px] font-semibold text-ink">
                          {p.name}
                          {p.jerseyNumber ? <span className="ml-1.5 text-ink-3">#{p.jerseyNumber}</span> : null}
                        </span>
                        {s?.confidence === 'strong' && sel === s.tasoPlayerId && (
                          <span className="inline-flex h-6 items-center rounded-full bg-win/15 px-2.5 text-[12px] font-semibold text-win">
                            {t('clubLink.suggested', 'Suggested')}
                          </span>
                        )}
                      </div>
                      {source.taso.length > 0 && (
                        <select
                          value={sel ?? ''}
                          onChange={(e) => setPlayerSel(p.id, e.target.value || null)}
                          aria-label={t('clubLink.playerSelectAria', 'Taso player for {{name}}', { name: p.name })}
                          className={`h-11 w-full rounded-[12px] border bg-[#0b1222] px-3 text-[15px] text-ink ${dup ? 'border-red-400' : 'border-white/[0.08]'} ${FOCUS}`}
                          data-testid="club-link-player-select"
                        >
                          <option value="">{t('clubLink.noMatch', 'No match in Taso')}</option>
                          {source.taso.map((tp) => (
                            <option key={tp.tasoPlayerId} value={tp.tasoPlayerId}>{tasoLabel(tp)}</option>
                          ))}
                        </select>
                      )}
                      {s?.confidence === 'check' && suggested && sel !== s.tasoPlayerId && (
                        <p className="flex flex-wrap items-center gap-2 text-[13px] text-action">
                          {t('clubLink.checkNumber', 'Check: {{name}} has another shirt number in Taso', { name: tasoLabel(suggested) })}
                          <button
                            type="button"
                            onClick={() => setPlayerSel(p.id, s.tasoPlayerId)}
                            className={`s1-ghost h-8 rounded-full px-3 text-[13px] font-semibold ${FOCUS}`}
                          >
                            {t('clubLink.choose', 'Choose')}
                          </button>
                        </p>
                      )}
                      {s?.note === 'ambiguous' && !sel && (
                        <p className="text-[13px] text-ink-3">{t('clubLink.ambiguous', 'Several players with the same name: choose yourself.')}</p>
                      )}
                      {dup && <p className="text-[13px] text-red-300">{t('clubLink.duplicate', 'This Taso player is chosen twice.')}</p>}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}

        {step === 'games' && source && (
          <section className="flex flex-col gap-2.5">
            <p className="px-1 text-[15px] leading-snug text-ink-2">
              {t('clubLink.gamesIntro', 'A game on the same day against the same opponent as a Taso match is linked to it instead of being created twice. Your lineups, events and report stay.')}
            </p>
            {gameSuggestions.length === 0 ? (
              <p className={`${CARD} px-4 py-4 text-[15px] text-ink-3`} data-testid="club-link-no-games">
                {t('clubLink.noGameMatches', 'No game matches a Taso match.')}
              </p>
            ) : (
              <ul className={`${CARD} flex flex-col divide-y divide-hairline px-4`}>
                {gameSuggestions.map((s) => {
                  const g = source.games[s.gameId];
                  const f = fixtureById.get(s.tasoMatchId);
                  return (
                    <li key={s.gameId} className="py-1" data-testid="club-link-game">
                      <label className="flex min-h-14 cursor-pointer items-center gap-3 py-2">
                        <input
                          type="checkbox"
                          checked={!!gameSel[s.gameId]}
                          onChange={(e) => setGameEdits((cur) => ({ ...cur, [s.gameId]: e.target.checked }))}
                          className="h-5 w-5 flex-shrink-0 accent-[var(--color-action,#f5b301)]"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block break-words text-[15px] font-semibold text-ink">
                            {dayLabel(g?.gameDate ?? '', locale)} · {g?.opponentName}
                          </span>
                          <span className="block text-[13px] leading-snug text-ink-3">
                            {t('clubLink.tasoMatch', 'Taso: {{opponent}} {{time}}', { opponent: f?.opponentName ?? '', time: formatClock(f?.time ?? '') })}
                            {s.confidence === 'check' ? ` · ${t('clubLink.checkOpponent', 'opponent name differs, check')}` : ''}
                          </span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}

        {step === 'summary' && (
          <section className="flex flex-col gap-3" data-testid="club-link-summary">
            <div role="note" className="flex items-start gap-3 rounded-[18px] border border-action/50 bg-action/10 px-4 py-3.5" data-testid="club-link-warning">
              <HiOutlineExclamationTriangle className="mt-0.5 h-5 w-5 flex-shrink-0 text-action" aria-hidden="true" />
              <div className="min-w-0 text-[14px] leading-snug text-ink-2">
                <p className="text-[16px] font-bold text-ink">{t('clubLink.warningTitle', 'The club sees the data that moves.')}</p>
                <p className="mt-1">
                  {mode === 'history'
                    ? t('clubLink.warningHistory', 'The move cannot be undone. The history becomes the club\'s: the club user and the team\'s coaches see it, and it stays with the club if you stop coaching the team.')
                    : t('clubLink.warningForward', 'The move cannot be undone. The team, its players and what you record for it from now on are the club\'s. Your older games stay yours.')}
                </p>
              </div>
            </div>
            {summary.status === 'loading' ? (
              <p role="status" className="px-1 text-[15px] text-ink-3">{t('clubAdmin.loading', 'Loading…')}</p>
            ) : summary.status === 'error' || !summary.counts ? (
              <p role="alert" className="px-1 text-[14px] text-red-300">{linkErrorText(summary.error ?? 'failed', t)}</p>
            ) : (
              <>
                <ul className={`${CARD} flex flex-col divide-y divide-hairline px-4`}>
                  <li className="py-3">
                    <span className="block text-[13px] text-ink-3">{t('clubLink.teamRow', 'Team')}</span>
                    <span className="block break-words text-[16px] font-semibold text-ink">
                      {team?.name} → {chosen?.team.name} · {chosen?.club.name}
                    </span>
                  </li>
                  <SummaryRow
                    label={t('clubLink.sumPlayers', 'Players')}
                    value={summary.counts.players}
                    sub={
                      summary.counts.mergedPlayerIds.length > 0
                        ? t('clubLink.sumPlayersMerge', '{{merged}} already in the club team (joined), {{fresh}} new', {
                            merged: summary.counts.mergedPlayerIds.length,
                            fresh: summary.counts.players - summary.counts.mergedPlayerIds.length,
                          })
                        : t('clubLink.sumPlayersSub', '{{count}} linked to Taso players', { count: summary.counts.playerLinks })
                    }
                    testId="club-link-sum-players"
                  />
                  <SummaryRow
                    label={t('clubLink.sumGames', 'Games')}
                    value={summary.counts.games}
                    sub={t('clubLink.sumGamesSub', '{{count}} linked to Taso matches', { count: summary.counts.fixtureLinks })}
                    testId="club-link-sum-games"
                  />
                  {mode === 'history' && <SummaryRow label={t('clubLink.sumPlans', 'Playing-time plans')} value={summary.counts.plans} />}
                  <SummaryRow label={t('clubLink.sumSessions', 'Practices')} value={summary.counts.sessions} />
                  <SummaryRow label={t('clubLink.sumReports', 'Match and day reports')} value={summary.counts.reports} />
                  {mode === 'history' && summary.counts.adjustments > 0 && (
                    <SummaryRow label={t('clubLink.sumAdjustments', 'Statistics corrections')} value={summary.counts.adjustments} />
                  )}
                </ul>
                {summary.counts.mergedPlayerIds.length > 0 && (
                  <div className="flex flex-col gap-1.5" data-testid="club-link-merged">
                    <h3 className={SECTION_TITLE}>{t('clubLink.mergedTitle', 'Already in the club team')}</h3>
                    <ul className={`${CARD} flex flex-col divide-y divide-hairline px-4`}>
                      {summary.counts.mergedPlayerIds.map((id) => {
                        const p = source?.roster.find((x) => x.id === id);
                        return (
                          <li key={id} className="py-2.5 text-[14px] text-ink-2">
                            {p?.name ?? id}
                            {p?.jerseyNumber ? ` #${p.jerseyNumber}` : ''}
                          </li>
                        );
                      })}
                    </ul>
                    <p className="px-1 text-[13px] leading-snug text-ink-3">
                      {t('clubLink.mergedNote', 'Another coach already has these players in the club team. They are counted as one player; your games keep them as they are.')}
                    </p>
                  </div>
                )}
                {summary.counts.conflictGameIds.length > 0 && (
                  <div className="flex flex-col gap-1.5" data-testid="club-link-conflicts">
                    <h3 className={SECTION_TITLE}>{t('clubLink.conflictTitle', 'Game already in the club team')}</h3>
                    <ul className={`${CARD} flex flex-col divide-y divide-hairline px-4`}>
                      {summary.counts.conflictGameIds.map((id) => {
                        const g = source?.games[id];
                        return (
                          <li key={id} className="py-2.5 text-[14px] text-ink-2">
                            {dayLabel(g?.gameDate ?? '', locale)} · {g?.opponentName}
                          </li>
                        );
                      })}
                    </ul>
                    <p className="px-1 text-[13px] leading-snug text-ink-3">
                      {t('clubLink.conflictNote', 'Another coach has already recorded these matches for the club team. The club keeps that version; yours does not move and stays only yours.')}
                    </p>
                  </div>
                )}
                {request && request.gameLinks.some((l) => !summary.counts?.conflictGameIds.includes(l.gameId)) && (
                  <div className="flex flex-col gap-1.5">
                    <h3 className={SECTION_TITLE}>{t('clubLink.linkedGames', 'Games linked to Taso matches')}</h3>
                    <ul className={`${CARD} flex flex-col divide-y divide-hairline px-4`}>
                      {request.gameLinks.filter((l) => !summary.counts?.conflictGameIds.includes(l.gameId)).map((l) => {
                        const g = source?.games[l.gameId];
                        return (
                          <li key={l.gameId} className="py-2.5 text-[14px] text-ink-2">
                            {dayLabel(g?.gameDate ?? '', locale)} · {g?.opponentName}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
                <p className="px-1 text-[13px] leading-snug text-ink-3">
                  {t('clubLink.statsNote', 'Statistics stay the same: nothing in the games changes, they now belong to the club team.')}
                </p>
                <div className={`${CARD} flex flex-col gap-2 px-4 py-3.5`} data-testid="club-link-copy">
                  <p className="text-[14px] leading-snug text-ink-2">
                    {t('clubLink.copyNote', 'Before the move you can save a copy of your data on this device. A copy is also kept on the server for 90 days in case the move was a mistake.')}
                  </p>
                  <button
                    type="button"
                    onClick={downloadCopy}
                    disabled={copyState === 'busy'}
                    className={`s1-ghost h-11 self-start rounded-full px-4 text-[14px] font-semibold disabled:opacity-50 ${FOCUS}`}
                    data-testid="club-link-download-copy"
                  >
                    {copyState === 'busy' ? t('clubLink.copyBusy', 'Saving…') : t('clubLink.copyButton', 'Download a copy')}
                  </button>
                  {copyState === 'done' && (
                    <p role="status" className="text-[13px] text-ink-3" data-testid="club-link-copy-done">{t('clubLink.copyDone', 'Copy saved.')}</p>
                  )}
                  {copyState === 'failed' && (
                    <p role="alert" className="text-[13px] text-red-300" data-testid="club-link-copy-failed">{t('clubLink.copyFailed', 'The copy could not be saved. You can still continue.')}</p>
                  )}
                </div>
                {summary.counts.teamLinked && summary.counts.toMove === 0 && (
                  <p className="px-1 text-[14px] text-ink-2" role="status">{t('clubLink.nothingMore', 'Everything here has already moved.')}</p>
                )}
                {pendingCount > 0 && (
                  <p className="px-1 text-[14px] text-action" role="status" data-testid="club-link-pending">
                    {t('clubLink.pendingSync', 'Some changes on this device are not synced yet. Wait until they are, then confirm.')}
                  </p>
                )}
              </>
            )}
            {error && (
              <p role="alert" className="px-1 text-[14px] text-red-300" data-testid="club-link-error">{linkErrorText(error, t)}</p>
            )}
          </section>
        )}

        {step === 'done' && done && (
          <section className="flex flex-col gap-3" data-testid="club-link-done">
            <p className={`${CARD} flex items-start gap-3 px-4 py-4 text-[15px] leading-snug text-ink`}>
              <HiCheck className="mt-0.5 h-5 w-5 flex-shrink-0 text-win" aria-hidden="true" />
              {t('clubLink.doneText', '{{team}} is now part of {{clubTeam}}.', { team: team?.name ?? '', clubTeam: chosen?.team.name ?? '' })}
            </p>
            {done.localFailed > 0 && (
              <p className="px-1 text-[14px] text-action" role="status">
                {t('clubLink.localFailed', 'Everything moved on the server. This device did not update fully: run the link again to finish.')}
              </p>
            )}
          </section>
        )}

        <div className="mt-2 flex items-center gap-3">
          {step !== 'done' && (
            <button
              type="button"
              onClick={back}
              className={`flex h-12 items-center gap-1 rounded-full px-4 text-[15px] font-semibold text-ink-2 ${FOCUS}`}
              data-testid="club-link-back"
            >
              <HiChevronLeft className="h-5 w-5" aria-hidden="true" />
              {step === 'pick' ? t('common.cancel', 'Cancel') : t('clubLink.back', 'Back')}
            </button>
          )}
          <span className="flex-1" />
          {step === 'summary' ? (
            <button
              type="button"
              onClick={confirm}
              disabled={busy || summary.status !== 'ready' || pendingCount > 0}
              className={`s1-primary h-12 rounded-full px-5 text-[15px] font-bold disabled:opacity-50 ${FOCUS}`}
              data-testid="club-link-confirm"
            >
              {busy ? t('clubLink.moving', 'Moving…') : mode === 'history' ? t('clubLink.confirmHistory', 'Move to the club') : t('clubLink.confirmForward', 'Link the team')}
            </button>
          ) : step === 'done' ? (
            <button type="button" onClick={onClose} className={`s1-primary h-12 rounded-full px-5 text-[15px] font-bold ${FOCUS}`} data-testid="club-link-finish">
              {t('common.close', 'Close')}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setStep(order[order.indexOf(step) + 1])}
              disabled={nextDisabled}
              className={`s1-primary h-12 rounded-full px-5 text-[15px] font-bold disabled:opacity-50 ${FOCUS}`}
              data-testid="club-link-next"
            >
              {t('clubLink.next', 'Next')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default ClubLinkTeamView;
