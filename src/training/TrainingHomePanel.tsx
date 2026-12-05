'use client';

import React, { useEffect, useMemo, useState } from 'react';
import type { TFunction } from 'i18next';
import { HiOutlineChevronRight, HiOutlineClipboardDocumentList, HiOutlineFire, HiOutlineSquares2X2, HiPlus } from 'react-icons/hi2';
import { HOME_CARD } from '@/components/HomeDashboard';
import { lazyModal } from '@/components/lazyModal';
import { useToast } from '@/contexts/ToastProvider';
import { useTeamsQuery } from '@/hooks/useTeamQueries';
import { blocksTotalMinutes, localDate, nextSessionDefaults, splitSessions } from './sessionBuilder';
import BodyLayer from './BodyLayer';
import { useTrainingSessions } from './useTrainingSessions';
import { attendanceSummary } from './practiceCard';
import type { TrainingSession } from './types';

/** Only accounts with the training flag open these: nobody else downloads them. */
const DrillLibrary = lazyModal(() => import('./DrillLibrary'), { warm: false });
const SessionEditor = lazyModal(() => import('./SessionEditor'), { warm: false });
const loadPracticeCard = () => import('./PracticeCard');
const PracticeCard = lazyModal(loadPracticeCard, { warm: false });

/** Past sessions shown before "show all". */
const PAST_SHOWN = 5;

/**
 * The Harjoitukset (Training) Home tab's panel. Shown only to accounts with
 * the `training` flag (src/training/feature.ts): "New session", the
 * sessions of the selected team (upcoming, then past), the drill library
 * ("Harjoitteet", own + MatchOps starter drills) and the warm-up plan
 * ("Lämmittely": the one plan the match view opens too, edited in one place;
 * a session's warm-up block is a copy of it). Plan: training-planner-plan.md,
 * section 3.
 */
export default function TrainingHomePanel({
  t,
  teamScope,
  locale,
  onOpenWarmup,
}: {
  t: TFunction;
  teamScope?: string;
  locale?: string;
  /** Opens the warm-up plan (the same modal as Seura > Valmennus and the match menu). */
  onOpenWarmup?: () => void;
}) {
  const [drillsOpen, setDrillsOpen] = useState(false);
  const [editing, setEditing] = useState<{ session: TrainingSession; isNew: boolean } | null>(null);
  /** The session whose Practice Card is open (by id: the card shows the stored session as it changes). */
  const [cardId, setCardId] = useState<string | null>(null);
  const [view, setView] = useState<'upcoming' | 'past'>('upcoming');
  const [allPast, setAllPast] = useState(false);
  const { showToast } = useToast();
  const { sessions, isLoading, isError, save, remove } = useTrainingSessions();
  const { data: teams = [] } = useTeamsQuery();

  // The Practice Card is opened on the field, often with no connection: fetch
  // its code now (the service worker keeps it), only for accounts that see this tab.
  useEffect(() => {
    loadPracticeCard().catch(() => {
      // Offline now: lazyModal retries when the card is opened.
    });
  }, []);

  const scopeTeam = teamScope && teamScope !== 'all' ? teamScope : null;
  const { upcoming, past } = useMemo(() => splitSessions(sessions, localDate(), scopeTeam), [sessions, scopeTeam]);
  const teamName = (id: string) => teams.find((x) => x.id === id)?.name ?? t('training.session.noTeam', 'No team');
  const cardSession = cardId ? sessions.find((s) => s.id === cardId) : undefined;
  const list = view === 'upcoming' ? upcoming : allPast ? past : past.slice(0, PAST_SHOWN);

  const dateFmt = useMemo(
    () => new Intl.DateTimeFormat(locale || undefined, { weekday: 'short', day: 'numeric', month: 'numeric' }),
    [locale],
  );
  const dateText = (date: string) => dateFmt.format(new Date(`${date}T12:00:00`));

  /** A new session starts from the previous practice (owner 2026-12-06, plan section 13 #6). */
  const startNew = () => {
    const draft = nextSessionDefaults(sessions, scopeTeam);
    setEditing({ session: draft.teamId ? draft : { ...draft, teamId: teams[0]?.id ?? '' }, isNew: true });
  };

  const saveSession = async (session: TrainingSession): Promise<boolean> => {
    const saved = await save(session);
    if (!saved) showToast(t('training.session.saveFailed', 'Could not save the session. Try again.'), 'error');
    return !!saved;
  };
  /** A change made on the Practice Card (attendance, groups): saved at once, local-first. */
  const saveFromCard = async (session: TrainingSession): Promise<boolean> => !!(await save(session));
  const deleteSession = async (id: string): Promise<boolean> => {
    const ok = await remove(id);
    if (ok && id === cardId) setCardId(null);
    if (!ok) showToast(t('training.session.deleteFailed', 'Could not delete the session. Try again.'), 'error');
    return ok;
  };

  const tab = (on: boolean) =>
    `h-11 flex-1 rounded-full text-[15px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action ${
      on ? 's1-primary' : 'text-ink-2 hover:text-ink'
    }`;

  return (
    <>
      <section className={`${HOME_CARD} flex flex-col gap-4 p-4`} data-testid="home-training-panel" aria-labelledby="home-training-title">
        <div className="flex items-center gap-3">
          <h2 id="home-training-title" className="min-w-0 flex-1 text-lg font-semibold leading-snug text-ink">
            {t('training.sessions.title', 'Sessions')}
          </h2>
          <button
            type="button"
            onClick={startNew}
            className="s1-primary flex h-11 flex-shrink-0 items-center gap-1.5 rounded-full pl-3.5 pr-5 text-[15px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            data-testid="training-new-session"
          >
            <HiPlus className="h-5 w-5" aria-hidden="true" />
            {t('training.sessions.new', 'New session')}
          </button>
        </div>

        {sessions.length > 0 && (
          <div role="group" aria-label={t('training.sessions.show', 'Show')} className="flex gap-1 rounded-full border border-white/10 bg-surface-2 p-1">
            <button type="button" className={tab(view === 'upcoming')} aria-pressed={view === 'upcoming'} onClick={() => setView('upcoming')} data-testid="sessions-upcoming">
              {t('training.sessions.upcoming', 'Upcoming')} ({upcoming.length})
            </button>
            <button type="button" className={tab(view === 'past')} aria-pressed={view === 'past'} onClick={() => setView('past')} data-testid="sessions-past">
              {t('training.sessions.past', 'Past')} ({past.length})
            </button>
          </div>
        )}

        {isError ? (
          <p role="alert" className="text-[14px] text-ink-2" data-testid="sessions-load-error">
            {t('training.sessions.loadFailed', 'Could not load your sessions. Try again later.')}
          </p>
        ) : !isLoading && list.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-4 text-center" data-testid="sessions-empty">
            <HiOutlineClipboardDocumentList className="h-9 w-9 text-ink-2" aria-hidden="true" />
            <p className="max-w-[34ch] text-sm leading-relaxed text-ink-3">
              {sessions.length === 0
                ? t('training.sessions.emptyBody', 'Plan a session: the blocks in order, from your drills or as free blocks, and stations with group rotation.')
                : view === 'upcoming'
                  ? t('training.sessions.noUpcoming', 'No upcoming sessions.')
                  : t('training.sessions.noPast', 'No past sessions.')}
            </p>
          </div>
        ) : (
          <ul className="flex flex-col gap-2" aria-label={view === 'upcoming' ? t('training.sessions.upcoming', 'Upcoming') : t('training.sessions.past', 'Past')}>
            {list.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => setCardId(s.id)}
                  className="s1-raised flex min-h-[64px] w-full items-center gap-3 rounded-[16px] px-3 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
                  data-testid="session-row"
                >
                  <span className="flex w-[68px] flex-shrink-0 flex-col">
                    <span className="text-[15px] font-bold capitalize leading-tight text-ink">{dateText(s.date)}</span>
                    <span className="text-[13px] tabular-nums text-ink-3">{s.startTime || '–'}</span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[16px] font-semibold text-ink">
                      {s.theme || t('training.sessions.untitled', 'Training session')}
                    </span>
                    <span className="block truncate text-[13px] text-ink-3">
                      {[
                        !scopeTeam ? teamName(s.teamId) : null,
                        s.location,
                        t('training.sessions.summary', '{{blocks}} blocks · {{minutes}} min', {
                          blocks: s.blocks.length,
                          minutes: blocksTotalMinutes(s.blocks),
                        }),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                  <AttendanceChip t={t} session={s} />
                  <HiOutlineChevronRight className="h-4 w-4 flex-shrink-0 text-ink-3" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
        {view === 'past' && !allPast && past.length > PAST_SHOWN && (
          <button
            type="button"
            onClick={() => setAllPast(true)}
            className="s1-ghost h-11 self-center rounded-full px-5 text-[15px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
          >
            {t('training.sessions.showAllPast', 'Show all ({{n}})', { n: past.length })}
          </button>
        )}
      </section>

      <div className={`${HOME_CARD} flex flex-col`}>
        <button
          type="button"
          onClick={() => setDrillsOpen(true)}
          data-testid="training-drills-row"
          className="group/row relative flex w-full items-stretch gap-3.5 rounded-[22px] pl-4 text-left transition-colors hover:bg-white/[0.04] active:bg-white/[0.06] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action"
        >
          <HiOutlineSquares2X2 className="h-[22px] w-[22px] flex-shrink-0 self-center text-ink-2" aria-hidden="true" />
          <span className="flex min-h-14 min-w-0 flex-1 items-center gap-3 py-2.5 pr-4">
            <span className="min-w-0 flex-1">
              <span className="block break-words text-base font-semibold leading-snug text-ink">{t('training.drills.title', 'Drills')}</span>
              <span className="block break-words text-[13px] leading-tight text-ink-3">
                {t('training.drillsRowSub', 'Your own drills and the MatchOps starter drills')}
              </span>
            </span>
            <HiOutlineChevronRight className="h-4 w-4 flex-shrink-0 text-ink-3" aria-hidden="true" />
          </span>
        </button>
        {onOpenWarmup && (
          <button
            type="button"
            onClick={onOpenWarmup}
            data-testid="training-warmup-row"
            className="group/row relative flex w-full items-stretch gap-3.5 rounded-[22px] pl-4 text-left transition-colors hover:bg-white/[0.04] active:bg-white/[0.06] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action"
          >
            <HiOutlineFire className="h-[22px] w-[22px] flex-shrink-0 self-center text-ink-2" aria-hidden="true" />
            <span className="flex min-h-14 min-w-0 flex-1 items-center gap-3 border-t border-hairline py-2.5 pr-4">
              <span className="min-w-0 flex-1">
                <span className="block break-words text-base font-semibold leading-snug text-ink">{t('training.warmupRow', 'Warm-up')}</span>
                <span className="block break-words text-[13px] leading-tight text-ink-3">
                  {t('training.warmupRowSub', 'Before games, and as a block in your sessions')}
                </span>
              </span>
              <HiOutlineChevronRight className="h-4 w-4 flex-shrink-0 text-ink-3" aria-hidden="true" />
            </span>
          </button>
        )}
      </div>

      <BodyLayer>
        {drillsOpen && <DrillLibrary isOpen onClose={() => setDrillsOpen(false)} />}
        {cardSession && (
          <PracticeCard
            session={cardSession}
            onChange={saveFromCard}
            onEdit={() => setEditing({ session: cardSession, isNew: false })}
            onClose={() => setCardId(null)}
            active={!editing}
          />
        )}
        {editing && (
          <SessionEditor
            session={editing.session}
            isNew={editing.isNew}
            onSave={saveSession}
            onDelete={editing.isNew ? undefined : deleteSession}
            onClose={() => setEditing(null)}
          />
        )}
      </BodyLayer>
    </>
  );
}

/** "11/14" on a session row once attendance has been taken (here = present or late). */
function AttendanceChip({ t, session }: { t: TFunction; session: TrainingSession }) {
  const summary = attendanceSummary(session.attendance);
  if (!summary) return null;
  return (
    <span
      className="flex-shrink-0 rounded-full bg-surface-2 px-2.5 py-1 text-[14px] font-bold tabular-nums text-ink"
      aria-label={t('training.sessions.attendanceLabel', '{{here}} of {{total}} here', summary)}
      data-testid="session-attendance"
    >
      {t('training.card.hereOfTotal', '{{here}}/{{total}}', summary)}
    </span>
  );
}
