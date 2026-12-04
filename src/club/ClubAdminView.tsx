'use client';

import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  HiXMark,
  HiOutlineLinkSlash,
  HiOutlinePauseCircle,
  HiOutlineUser,
  HiOutlineInbox,
  HiOutlineExclamationTriangle,
  HiOutlinePlus,
  HiOutlineEnvelope,
  HiOutlineUserPlus,
} from 'react-icons/hi2';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { useModalCloseVisible } from '@/styles/modalStyles';
import { buildClubAdminOverview, type ClubAdminCoach, type ClubAdminTeam } from '@/club/clubAdmin';
import { useClubAccess, useClubCoaches } from '@/club/useClubAccess';
import { useClubActions, useClubPending } from '@/club/useClubInvitations';
import type { ClubActionError } from '@/club/clubActions';
import { clubActionErrorText } from '@/club/clubActionText';
import { InviteCoachSheet, RemoveCoachSheet } from '@/club/ClubSheets';
import type { ClubPendingItem, ClubTeam } from '@/types/club';

/**
 * "Seura -> Seuran hallinta" (club-layer-plan.md 7.1), the club user's view of
 * one club, behind the `club_layer` flag.
 *
 * - The club name, the Taso connection (no key exists yet: always "not
 *   connected"), the club's teams with their coaches (team_access + the
 *   coaches' names and sign-in emails, migration 072).
 * - Part 3 (migration 074): "+ Invite a coach" per team, removing a coach, and
 *   "Pending": open invitations (cancel) and coaches' requests (approve /
 *   reject). Every write is a server RPC (useClubActions).
 * - A suspended club shows the "club paused" notice and offers no action
 *   (the RPCs refuse them too, plan 3.8).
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
const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action';

type T = ReturnType<typeof useTranslation>['t'];

const coachLabel = (c: { name: string | null; email: string | null }, t: T) =>
  c.name ?? c.email ?? t('clubAdmin.coachUnknown', 'Coach');

function TeamCard({
  entry,
  t,
  canManage,
  onInvite,
  onRemove,
}: {
  entry: ClubAdminTeam;
  t: T;
  /** Not paused: invite and remove are offered. */
  canManage: boolean;
  onInvite: (team: ClubTeam) => void;
  onRemove: (team: ClubTeam, coach: ClubAdminCoach) => void;
}) {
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
              {canManage && (
                <button
                  type="button"
                  onClick={() => onRemove(team, c)}
                  aria-label={t('clubAdmin.remove.aria', 'Remove {{coach}} from the team', { coach: coachLabel(c, t) })}
                  className={`${PILL} min-h-11 text-ink-3 hover:text-ink ${FOCUS}`}
                  data-testid="club-admin-remove-coach"
                >
                  {t('clubAdmin.remove.button', 'Remove')}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canManage && (
        <button
          type="button"
          onClick={() => onInvite(team)}
          className={`mt-2.5 flex h-11 w-full items-center justify-center gap-2 rounded-full border border-dashed border-action/50 text-[15px] font-semibold text-action ${FOCUS}`}
          data-testid="club-admin-invite"
        >
          <HiOutlinePlus className="h-5 w-5" aria-hidden="true" />
          {t('clubAdmin.invite.button', 'Invite a coach')}
        </button>
      )}
    </li>
  );
}

function PendingRow({
  item,
  teamName,
  canManage,
  locale,
  t,
  onAction,
}: {
  item: ClubPendingItem;
  teamName: string;
  canManage: boolean;
  locale: string;
  t: T;
  onAction: (item: ClubPendingItem, action: 'cancel' | 'approve' | 'reject') => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const run = async (action: 'cancel' | 'approve' | 'reject') => {
    setBusy(true);
    await onAction(item, action);
    setBusy(false);
  };
  const isInvite = item.kind === 'invitation';
  const label = item.name ?? item.email ?? t('clubAdmin.coachUnknown', 'Coach');
  const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'numeric' }) : '');
  const Icon = isInvite ? HiOutlineEnvelope : HiOutlineUserPlus;
  return (
    <li className="flex flex-col gap-2 py-3" data-testid={isInvite ? 'club-pending-invitation' : 'club-pending-request'}>
      <div className="flex items-start gap-3">
        <Icon className="mt-0.5 h-5 w-5 flex-shrink-0 text-ink-2" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="break-words text-[15px] font-semibold leading-snug text-ink">{label}</p>
          {item.name && item.email && <p className="break-all text-[13px] leading-tight text-ink-3">{item.email}</p>}
          <p className="mt-0.5 text-[13px] leading-snug text-ink-2">
            {isInvite
              ? t('clubAdmin.pending.invitedTo', 'Invited to {{team}} · valid until {{date}}', { team: teamName, date: date(item.expiresAt) })
              : t('clubAdmin.pending.asksFor', 'Asks to join {{team}}', { team: teamName })}
          </p>
        </div>
      </div>
      {canManage && (
        <div className="flex flex-wrap justify-end gap-2 pl-8">
          {isInvite ? (
            <button type="button" disabled={busy} onClick={() => run('cancel')} className={`s1-ghost h-11 rounded-full px-4 text-[14px] font-semibold disabled:opacity-50 ${FOCUS}`} data-testid="club-pending-cancel">
              {t('clubAdmin.pending.cancel', 'Cancel invitation')}
            </button>
          ) : (
            <>
              <button type="button" disabled={busy} onClick={() => run('reject')} className={`s1-ghost h-11 rounded-full px-4 text-[14px] font-semibold disabled:opacity-50 ${FOCUS}`} data-testid="club-pending-reject">
                {t('clubAdmin.pending.reject', 'Decline')}
              </button>
              <button type="button" disabled={busy} onClick={() => run('approve')} className={`s1-primary h-11 rounded-full px-5 text-[14px] font-bold disabled:opacity-50 ${FOCUS}`} data-testid="club-pending-approve">
                {t('clubAdmin.pending.approve', 'Approve')}
              </button>
            </>
          )}
        </div>
      )}
    </li>
  );
}

const ClubAdminView: React.FC<ClubAdminViewProps> = ({ clubId, onClose }) => {
  const { t, i18n } = useTranslation();
  const { userId, access, status, refetch } = useClubAccess();
  const { coaches, status: coachesStatus } = useClubCoaches(clubId);
  const pending = useClubPending(clubId);
  const actions = useClubActions();
  const [inviteTeam, setInviteTeam] = useState<ClubTeam | null>(null);
  const [removing, setRemoving] = useState<{ team: ClubTeam; coach: ClubAdminCoach } | null>(null);
  const [pendingError, setPendingError] = useState<ClubActionError | null>(null);
  const showClose = useModalCloseVisible();
  const sheetOpen = inviteTeam !== null || removing !== null;
  useEscapeToClose(!sheetOpen, onClose);
  useModalHardwareBack(true, onClose);

  const overview = useMemo(
    () => (userId && access ? buildClubAdminOverview(access, clubId, userId, coaches) : null),
    [userId, access, clubId, coaches],
  );
  const canManage = overview !== null && !overview.paused;
  const teamName = (id: string) => overview?.teams.find((e) => e.team.id === id)?.team.name ?? '';
  const onPendingAction = async (item: ClubPendingItem, action: 'cancel' | 'approve' | 'reject') => {
    setPendingError(null);
    const result =
      action === 'cancel' ? await actions.cancelInvitation(item.id) : await actions.decideRequest(item.id, action === 'approve');
    if (!result.ok) setPendingError(result.error);
  };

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
                    <TeamCard
                      key={entry.team.id}
                      entry={entry}
                      t={t}
                      canManage={canManage}
                      onInvite={setInviteTeam}
                      onRemove={(team, coach) => setRemoving({ team, coach })}
                    />
                  ))}
                </ul>
              )}
            </section>

            <section aria-labelledby="club-admin-pending" className="flex flex-col gap-2.5" data-testid="club-admin-pending">
              <h3 id="club-admin-pending" className={SECTION_TITLE}>
                {t('clubAdmin.pendingTitle', 'Pending')}
                {pending.items.length > 0 ? ` · ${pending.items.length}` : ''}
              </h3>
              {pendingError && (
                <p role="alert" className="px-1 text-[14px] text-red-300" data-testid="club-pending-error">
                  {clubActionErrorText(pendingError, t)}
                </p>
              )}
              {pending.status === 'error' ? (
                <p role="status" className={`${CARD} px-4 py-4 text-[15px] text-ink-3`} data-testid="club-pending-load-error">
                  {t('clubAdmin.pendingLoadFailed', "Couldn't load the pending requests and invitations.")}
                </p>
              ) : pending.items.length === 0 ? (
                <div className={`${CARD} flex items-start gap-3.5 px-4 py-4`}>
                  <HiOutlineInbox className="mt-0.5 h-[22px] w-[22px] flex-shrink-0 text-ink-3" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="text-[15px] font-semibold text-ink-2">
                      {pending.status === 'loading' ? t('clubAdmin.loading', 'Loading…') : t('clubAdmin.pendingEmpty', 'No pending requests or invitations.')}
                    </p>
                    <p className="mt-0.5 text-[13px] leading-snug text-ink-3">
                      {t('clubAdmin.pendingSub', "Coaches' requests to join and the invitations you send appear here.")}
                    </p>
                  </div>
                </div>
              ) : (
                <ul className={`${CARD} flex flex-col divide-y divide-hairline px-4`}>
                  {pending.items.map((item) => (
                    <PendingRow
                      key={item.id}
                      item={item}
                      teamName={teamName(item.clubTeamId)}
                      canManage={canManage}
                      locale={i18n?.language ?? 'fi'}
                      t={t}
                      onAction={onPendingAction}
                    />
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </div>
      {inviteTeam && (
        <InviteCoachSheet
          teamName={inviteTeam.name}
          onInvite={(email, name) => actions.invite(inviteTeam.id, email, name)}
          onClose={() => setInviteTeam(null)}
        />
      )}
      {removing && (
        <RemoveCoachSheet
          coachLabel={coachLabel(removing.coach, t)}
          teamName={removing.team.name}
          onRemove={() => actions.removeCoach(removing.team.id, removing.coach.userId)}
          onClose={() => setRemoving(null)}
        />
      )}
    </div>
  );
};

export default ClubAdminView;
