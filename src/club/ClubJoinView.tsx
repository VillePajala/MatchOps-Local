'use client';

import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiXMark, HiOutlineMagnifyingGlass, HiOutlineBuildingOffice2, HiChevronLeft, HiCheck, HiOutlineClock } from 'react-icons/hi2';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { useModalCloseVisible } from '@/styles/modalStyles';
import { MIN_CLUB_QUERY, type ClubActionError } from '@/club/clubActions';
import { clubActionErrorText, clubPrivacyText } from '@/club/clubActionText';
import { useClubActions, useJoinClubSearch, useJoinClubTeams, useMyTeamAccessRequests } from '@/club/useClubInvitations';
import type { JoinClub } from '@/types/club';

/**
 * "Liity seuran joukkueeseen" (club-layer-plan.md 3.3), behind the
 * `club_layer` flag: a coach finds an active club by name (at least 3
 * characters; the server answers id + name only, at most 10), picks one of its
 * teams in use and asks for access. The club user approves or declines in
 * Seuran hallinta. The coach's own open requests are listed with "Withdraw".
 * Before asking, the screen says plainly that the team's data belongs to the
 * club (plan 7.2).
 */

const SECTION_TITLE = 'px-1 text-xs font-semibold uppercase tracking-[0.09em] text-ink-3';
const CARD = 's1-list';
const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action';

/** Waits until typing pauses before searching. */
function useDebounced(value: string, ms: number): string {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(id);
  }, [value, ms]);
  return v;
}

function ClubTeams({ club, onError }: { club: JoinClub; onError: (e: ClubActionError | null) => void }) {
  const { t } = useTranslation();
  const { items, status } = useJoinClubTeams(club.id);
  const { requestAccess } = useClubActions();
  const [busyId, setBusyId] = useState<string | null>(null);

  const ask = async (teamId: string) => {
    setBusyId(teamId);
    onError(null);
    const result = await requestAccess(teamId);
    setBusyId(null);
    if (!result.ok) onError(result.error);
  };

  if (status === 'loading') return <p role="status" className="px-1 text-[15px] text-ink-3">{t('clubAdmin.loading', 'Loading…')}</p>;
  if (status === 'error')
    return <p role="status" className="px-1 text-[15px] text-ink-3">{t('clubJoin.loadFailed', "Couldn't load. Check your connection and try again.")}</p>;
  if (items.length === 0)
    return <p className={`${CARD} px-4 py-4 text-[15px] text-ink-3`}>{t('clubJoin.noTeams', 'The club has no teams in MatchOps yet.')}</p>;

  return (
    <ul className={`${CARD} flex flex-col divide-y divide-hairline px-4`} aria-label={t('clubJoin.teamsLabel', 'Teams of {{club}}', { club: club.name })}>
      {items.map((team) => (
        <li key={team.id} className="flex min-h-14 items-center gap-3 py-2.5" data-testid="club-join-team">
          <div className="min-w-0 flex-1">
            <p className="break-words text-[16px] font-semibold leading-snug text-ink">{team.name}</p>
            {team.categoryName && <p className="text-[13px] text-ink-3">{team.categoryName}</p>}
          </div>
          {team.hasAccess ? (
            <span className="inline-flex h-8 items-center gap-1.5 rounded-full bg-win/15 px-3 text-[13px] font-semibold text-win">
              <HiCheck className="h-4 w-4" aria-hidden="true" />
              {t('clubJoin.youCoach', 'You coach this')}
            </span>
          ) : team.requestPending ? (
            <span className="inline-flex h-8 items-center gap-1.5 rounded-full bg-white/[0.06] px-3 text-[13px] font-semibold text-ink-2">
              <HiOutlineClock className="h-4 w-4" aria-hidden="true" />
              {t('clubJoin.waiting', 'Waiting')}
            </span>
          ) : (
            <button
              type="button"
              disabled={busyId !== null}
              onClick={() => ask(team.id)}
              className={`s1-primary h-11 flex-shrink-0 rounded-full px-4 text-[14px] font-bold disabled:opacity-50 ${FOCUS}`}
              data-testid="club-join-request"
            >
              {busyId === team.id ? t('clubJoin.sending', 'Sending…') : t('clubJoin.request', 'Ask to join')}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

const ClubJoinView: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { t } = useTranslation();
  const showClose = useModalCloseVisible();
  const [query, setQuery] = useState('');
  const [club, setClub] = useState<JoinClub | null>(null);
  const [error, setError] = useState<ClubActionError | null>(null);
  const debounced = useDebounced(query, 300);
  const search = useJoinClubSearch(club ? '' : debounced);
  const requests = useMyTeamAccessRequests();
  const { withdrawRequest } = useClubActions();

  const back = club ? () => setClub(null) : onClose;
  useEscapeToClose(true, back);
  useModalHardwareBack(true, onClose);

  const withdraw = async (id: string) => {
    setError(null);
    const result = await withdrawRequest(id);
    if (!result.ok) setError(result.error);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="club-join-title"
      data-testid="club-join-view"
      className="s1-canvas fixed inset-0 z-[60] overflow-y-auto font-ui text-ink antialiased"
      style={{ paddingTop: 'max(14px, env(safe-area-inset-top))', paddingBottom: 'max(24px, env(safe-area-inset-bottom))' }}
    >
      <div className="mx-auto flex w-full max-w-[720px] flex-col gap-4 px-4 sm:px-7">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-ink-3">{t('clubJoin.eyebrow', 'Club')}</p>
            <h2 id="club-join-title" className="break-words font-display text-[clamp(30px,6vw,38px)] font-extrabold leading-none">
              {t('clubJoin.title', 'Join a club team')}
            </h2>
          </div>
          {showClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={t('common.close', 'Close')}
              data-testid="club-join-close"
              className={`flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full border border-white/10 bg-surface-2 text-ink ${FOCUS}`}
            >
              <HiXMark className="h-5 w-5" aria-hidden="true" />
            </button>
          )}
        </div>

        <p className="rounded-[18px] border border-action/40 bg-action/10 px-4 py-3.5 text-[14px] leading-snug text-ink-2" data-testid="club-join-privacy">
          {clubPrivacyText(t)}
        </p>

        {error && (
          <p role="alert" className="px-1 text-[14px] text-red-300" data-testid="club-join-error">
            {clubActionErrorText(error, t)}
          </p>
        )}

        {club ? (
          <section aria-labelledby="club-join-club" className="flex flex-col gap-2.5">
            <button
              type="button"
              onClick={() => setClub(null)}
              className={`flex h-11 items-center gap-1 self-start rounded-full pr-3 text-[15px] font-semibold text-action ${FOCUS}`}
              data-testid="club-join-back"
            >
              <HiChevronLeft className="h-5 w-5" aria-hidden="true" />
              {t('clubJoin.otherClub', 'Another club')}
            </button>
            <h3 id="club-join-club" className="px-1 font-display text-[24px] font-bold leading-tight">{club.name}</h3>
            <ClubTeams club={club} onError={setError} />
          </section>
        ) : (
          <section aria-labelledby="club-join-search-label" className="flex flex-col gap-2.5">
            <label id="club-join-search-label" htmlFor="club-join-search" className={SECTION_TITLE}>
              {t('clubJoin.searchLabel', 'Find your club')}
            </label>
            <div className="relative">
              <HiOutlineMagnifyingGlass className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-ink-3" aria-hidden="true" />
              <input
                id="club-join-search"
                type="search"
                autoFocus
                autoComplete="off"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('clubJoin.searchPlaceholder', 'Club name')}
                className="h-12 w-full rounded-[14px] border border-white/[0.08] bg-[#0b1222] pl-12 pr-4 text-[16px] text-ink placeholder:text-ink-3/60 focus:border-action/60 focus:outline-none"
                data-testid="club-join-search"
              />
            </div>
            {query.trim().length < MIN_CLUB_QUERY ? (
              <p className="px-1 text-[13px] text-ink-3">{t('clubJoin.searchHint', 'Type at least 3 letters of the club name.')}</p>
            ) : search.status === 'error' ? (
              <p role="status" className="px-1 text-[15px] text-ink-3">{t('clubJoin.loadFailed', "Couldn't load. Check your connection and try again.")}</p>
            ) : search.status === 'ready' && search.items.length === 0 ? (
              <p role="status" className="px-1 text-[15px] text-ink-3" data-testid="club-join-no-hits">
                {t('clubJoin.noHits', 'No club found. Clubs appear here once they use MatchOps.')}
              </p>
            ) : (
              <ul className={`${CARD} flex flex-col divide-y divide-hairline px-2`} aria-live="polite">
                {search.items.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setClub(c);
                      }}
                      className={`flex min-h-14 w-full items-center gap-3 rounded-[12px] px-2 text-left text-[16px] font-semibold text-ink ${FOCUS}`}
                      data-testid="club-join-hit"
                    >
                      <HiOutlineBuildingOffice2 className="h-5 w-5 flex-shrink-0 text-ink-2" aria-hidden="true" />
                      <span className="min-w-0 flex-1 break-words">{c.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {requests.items.length > 0 && (
          <section aria-labelledby="club-join-requests" className="flex flex-col gap-2.5" data-testid="club-join-my-requests">
            <h3 id="club-join-requests" className={SECTION_TITLE}>{t('clubJoin.myRequests', 'Your requests')}</h3>
            <ul className={`${CARD} flex flex-col divide-y divide-hairline px-4`}>
              {requests.items.map((r) => (
                <li key={r.id} className="flex min-h-14 items-center gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-[15px] font-semibold text-ink">{r.teamName}</p>
                    <p className="text-[13px] text-ink-3">{t('clubJoin.requestWaiting', '{{club}} · waiting for the club user', { club: r.clubName })}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => withdraw(r.id)}
                    className={`s1-ghost h-11 flex-shrink-0 rounded-full px-4 text-[14px] font-semibold ${FOCUS}`}
                    data-testid="club-join-withdraw"
                  >
                    {t('clubJoin.withdraw', 'Withdraw')}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
};

export default ClubJoinView;
