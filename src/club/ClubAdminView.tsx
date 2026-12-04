'use client';

import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  HiXMark,
  HiOutlineLinkSlash,
  HiOutlinePauseCircle,
  HiOutlineUser,
  HiOutlineInbox,
  HiOutlineExclamationTriangle,
} from 'react-icons/hi2';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { useModalCloseVisible } from '@/styles/modalStyles';
import { buildClubAdminOverview, type ClubAdminTeam } from '@/club/clubAdmin';
import { useClubAccess, useClubCoaches } from '@/club/useClubAccess';

/**
 * "Seura -> Seuran hallinta" (club-layer-plan.md 7.1), the club user's view of
 * one club, behind the `club_layer` flag. Phase 1 part 2: READ-ONLY.
 *
 * - The club name, the Taso connection (no key exists yet: always "not
 *   connected"), the club's teams with their coaches (team_access + the
 *   coaches' names and sign-in emails, migration 072) and the pending items (requests
 *   and invitations arrive in part 3: an empty state for now).
 * - A suspended club shows the "club paused" notice; nothing here writes, so
 *   paused and active differ only by the notice until the write actions come.
 *
 * Full-screen like the Playbook library: back / Escape / the X close it.
 * Lazily loaded from the Seura tab, only for club users.
 */

interface ClubAdminViewProps {
  clubId: string;
  onClose: () => void;
}

const SECTION_TITLE = 'px-1 text-xs font-semibold uppercase tracking-[0.09em] text-ink-3';
const CARD = 's1-list';
const PILL = 'inline-flex h-7 flex-shrink-0 items-center rounded-full px-3 text-[13px] font-semibold';

function TeamCard({ entry, t }: { entry: ClubAdminTeam; t: ReturnType<typeof useTranslation>['t'] }) {
  const { team, coaches } = entry;
  const headingId = `club-team-${team.id}`;
  return (
    <li className={`${CARD} px-4 py-3.5`} aria-labelledby={headingId} data-testid="club-admin-team">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h4 id={headingId} className="break-words font-display text-[22px] font-bold leading-tight text-ink">
            {team.name}
          </h4>
          <p className="text-[13px] leading-snug text-ink-3">
            {/* No count when there are none: "No coaches" says it below. */}
            {[team.categoryName, coaches.length > 0 ? t('clubAdmin.coachesCount', '{{count}} coaches', { count: coaches.length }) : null]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        <span
          className={`${PILL} ${team.enabled ? 'bg-win/15 text-win' : 'bg-white/[0.06] text-ink-3'}`}
          data-testid="club-admin-team-state"
        >
          {team.enabled ? t('clubAdmin.teamInUse', 'In use') : t('clubAdmin.teamNotInUse', 'Not in use')}
        </span>
      </div>
      {coaches.length === 0 ? (
        <p className="mt-2.5 border-t border-hairline pt-2.5 text-[15px] text-ink-3">{t('clubAdmin.noCoaches', 'No coaches')}</p>
      ) : (
        <ul className="mt-2.5 flex flex-col border-t border-hairline pt-1" aria-label={t('clubAdmin.coachesCount', '{{count}} coaches', { count: coaches.length })}>
          {coaches.map((c) => (
            <li key={c.userId} className="flex min-h-11 items-center gap-3 py-1.5" data-testid="club-admin-coach">
              <HiOutlineUser className="h-5 w-5 flex-shrink-0 text-ink-2" aria-hidden="true" />
              {/* By name with the email under it in small text; the email alone
                  when the coach has no name (owner decision 2026-12-04). */}
              <span className="min-w-0 flex-1">
                <span className="block break-words text-[15px] font-semibold leading-snug text-ink" data-testid="club-admin-coach-name">
                  {c.name ?? c.email ?? t('clubAdmin.coachUnknown', 'Coach')}
                </span>
                {c.name && c.email && (
                  <span className="block break-all text-[13px] leading-tight text-ink-3" data-testid="club-admin-coach-email">
                    {c.email}
                  </span>
                )}
              </span>
              {c.isSelf && (
                <span className={`${PILL} bg-action/15 text-action`}>{t('clubAdmin.coachYou', 'You')}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

const ClubAdminView: React.FC<ClubAdminViewProps> = ({ clubId, onClose }) => {
  const { t } = useTranslation();
  const { userId, access, status, refetch } = useClubAccess();
  const { coaches, status: coachesStatus } = useClubCoaches(clubId);
  const showClose = useModalCloseVisible();
  useEscapeToClose(true, onClose);
  useModalHardwareBack(true, onClose);

  const overview = useMemo(
    () => (userId && access ? buildClubAdminOverview(access, clubId, userId, coaches) : null),
    [userId, access, clubId, coaches],
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="club-admin-title"
      data-testid="club-admin-view"
      className="s1-canvas fixed inset-0 z-[60] overflow-y-auto font-ui text-ink antialiased"
      style={{ paddingTop: 'max(14px, env(safe-area-inset-top))', paddingBottom: 'max(24px, env(safe-area-inset-bottom))' }}
    >
      <div className="mx-auto flex w-full max-w-[720px] flex-col gap-4 px-4 sm:px-7">
        {/* Header: what this is + the club. Back = the phone's back button; the
            X shows where there is none (useModalCloseVisible). */}
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-ink-3">
              {t('clubAdmin.title', 'Club management')}
            </p>
            <h2 id="club-admin-title" className="break-words font-display text-[clamp(32px,6vw,40px)] font-extrabold leading-none">
              {overview?.club.name ?? t('clubAdmin.title', 'Club management')}
            </h2>
          </div>
          {showClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={t('common.close', 'Close')}
              data-testid="club-admin-close"
              className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full border border-white/10 bg-surface-2 text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
            >
              <HiXMark className="h-5 w-5" aria-hidden="true" />
            </button>
          )}
        </div>

        {!overview ? (
          status === 'error' ? (
            <div role="alert" className={`${CARD} flex flex-col gap-3 px-4 py-4`} data-testid="club-admin-error">
              <p className="flex items-start gap-2.5 text-[15px] text-ink-2">
                <HiOutlineExclamationTriangle className="mt-0.5 h-5 w-5 flex-shrink-0 text-ink-3" aria-hidden="true" />
                {t('clubAdmin.loadFailed', "Couldn't load the club. Check your connection and try again.")}
              </p>
              <button
                type="button"
                onClick={refetch}
                className="s1-ghost h-12 self-start rounded-full px-5 text-[15px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
              >
                {t('clubAdmin.retry', 'Try again')}
              </button>
            </div>
          ) : status === 'ready' ? (
            <p role="status" className="px-1 text-[15px] text-ink-3" data-testid="club-admin-not-found">
              {t('clubAdmin.notFound', 'Club not found, or you are no longer its club user.')}
            </p>
          ) : (
            <p role="status" className="px-1 text-[15px] text-ink-3" data-testid="club-admin-loading">
              {t('clubAdmin.loading', 'Loading…')}
            </p>
          )
        ) : (
          <>
            {overview.paused && (
              <div role="status" className="flex items-start gap-3 rounded-[18px] border border-action/40 bg-action/10 px-4 py-3.5" data-testid="club-admin-paused">
                <HiOutlinePauseCircle className="mt-0.5 h-6 w-6 flex-shrink-0 text-action" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="text-base font-semibold text-ink">{t('clubAdmin.pausedTitle', 'The club is paused')}</p>
                  <p className="mt-0.5 text-[14px] leading-snug text-ink-2">
                    {t(
                      'clubAdmin.pausedBody',
                      "Everything stays visible, but nothing can be changed until the club is active again. Coaches see their teams' data but cannot add or change it.",
                    )}
                  </p>
                </div>
              </div>
            )}

            {/* Taso connection: no key can be added yet (part 3+), so it is
                always "not connected" for now. */}
            <section aria-labelledby="club-admin-taso" className={`${CARD} flex items-start gap-3.5 px-4 py-3.5`} data-testid="club-admin-taso">
              <HiOutlineLinkSlash className="mt-0.5 h-[22px] w-[22px] flex-shrink-0 text-ink-2" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <h3 id="club-admin-taso" className="text-base font-semibold text-ink">{t('clubAdmin.tasoLabel', 'Taso connection')}</h3>
                  <span className={`${PILL} bg-white/[0.06] text-ink-2`} data-testid="club-admin-taso-state">
                    {t('clubAdmin.tasoNotConnected', 'Not connected')}
                  </span>
                </div>
                <p className="mt-1 text-[13px] leading-snug text-ink-3">
                  {t('clubAdmin.tasoNotConnectedSub', "The club's Taso key has not been added. Matches and players come from Taso only after that.")}
                </p>
              </div>
            </section>

            <section aria-labelledby="club-admin-teams" className="flex flex-col gap-2.5">
              <h3 id="club-admin-teams" className={SECTION_TITLE}>
                {t('clubAdmin.teamsTitle', 'Teams')} · {overview.teams.length}
              </h3>
              {coachesStatus === 'error' && (
                <p role="status" className="px-1 text-[13px] text-ink-3" data-testid="club-admin-coaches-error">
                  {t('clubAdmin.coachesLoadFailed', "Couldn't load the coaches' names and email addresses.")}
                </p>
              )}
              {overview.teams.length === 0 ? (
                <p className={`${CARD} px-4 py-4 text-[15px] text-ink-3`}>{t('clubAdmin.teamsEmpty', 'The club has no teams yet.')}</p>
              ) : (
                <ul className="flex flex-col gap-2.5">
                  {overview.teams.map((entry) => (
                    <TeamCard key={entry.team.id} entry={entry} t={t} />
                  ))}
                </ul>
              )}
            </section>

            {/* Requests and invitations come in part 3; until then always empty. */}
            <section aria-labelledby="club-admin-pending" className="flex flex-col gap-2.5" data-testid="club-admin-pending">
              <h3 id="club-admin-pending" className={SECTION_TITLE}>{t('clubAdmin.pendingTitle', 'Pending')}</h3>
              <div className={`${CARD} flex items-start gap-3.5 px-4 py-4`}>
                <HiOutlineInbox className="mt-0.5 h-[22px] w-[22px] flex-shrink-0 text-ink-3" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="text-[15px] font-semibold text-ink-2">{t('clubAdmin.pendingEmpty', 'No pending requests or invitations.')}</p>
                  <p className="mt-0.5 text-[13px] leading-snug text-ink-3">
                    {t('clubAdmin.pendingSub', "Coaches' requests to join and the invitations you send appear here.")}
                  </p>
                </div>
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
};

export default ClubAdminView;
