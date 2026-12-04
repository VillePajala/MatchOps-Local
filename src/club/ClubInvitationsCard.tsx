'use client';

import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiCheck, HiOutlineBuildingOffice2 } from 'react-icons/hi2';
import { useClubActions, useMyClubInvitations } from '@/club/useClubInvitations';
import type { ClubActionError } from '@/club/clubActions';
import { clubActionErrorText, clubPrivacyText } from '@/club/clubActionText';
import type { MyClubInvitation } from '@/types/club';

/**
 * Invitations to club teams addressed to the signed-in account
 * (club-layer-plan.md 3.2 / 7.2), shown on Home once the coach has signed in
 * or signed up with the invited email. Each card says plainly, before
 * accepting, that the team's data belongs to the club. Accepting creates the
 * team access on the server; declining closes the invitation.
 *
 * Render only when the `club_layer` flag is on; nothing shows without
 * invitations.
 */

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action';

function InvitationCard({ invitation, onDone }: { invitation: MyClubInvitation; onDone: (accepted: boolean) => void }) {
  const { t } = useTranslation();
  const { respondInvitation } = useClubActions();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ClubActionError | null>(null);
  const headingId = `club-invitation-${invitation.id}`;

  const respond = async (accept: boolean) => {
    setBusy(true);
    setError(null);
    const result = await respondInvitation(invitation.id, accept);
    // On success the list refreshes and this card goes away.
    if (result.ok) onDone(accept);
    else {
      setError(result.error);
      setBusy(false);
    }
  };

  return (
    <section
      aria-labelledby={headingId}
      className="rounded-[20px] border border-action/40 bg-action/10 px-4 py-4"
      data-testid="club-invitation-card"
    >
      <p className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[0.12em] text-action">
        <HiOutlineBuildingOffice2 className="h-4 w-4" aria-hidden="true" />
        {t('clubInvite.eyebrow', 'Invitation to a club team')}
      </p>
      <h3 id={headingId} className="mt-1.5 break-words font-display text-[22px] font-bold leading-tight text-ink">
        {t('clubInvite.title', '{{club}} invites you to coach {{team}}', { club: invitation.clubName, team: invitation.teamName })}
      </h3>
      <p className="mt-2 text-[14px] leading-snug text-ink-2" data-testid="club-invitation-privacy">
        {clubPrivacyText(t)}
      </p>
      {error && (
        <p role="alert" className="mt-2 text-[14px] text-red-300" data-testid="club-invitation-error">
          {clubActionErrorText(error, t)}
        </p>
      )}
      <div className="mt-3 flex gap-3">
        <button
          type="button"
          disabled={busy}
          onClick={() => respond(false)}
          className={`s1-ghost h-12 flex-1 rounded-full text-[15px] font-semibold disabled:opacity-50 ${FOCUS}`}
          data-testid="club-invitation-decline"
        >
          {t('clubInvite.decline', 'Decline')}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => respond(true)}
          className={`s1-primary flex h-12 flex-1 items-center justify-center gap-2 rounded-full text-[15px] font-bold disabled:opacity-50 ${FOCUS}`}
          data-testid="club-invitation-accept"
        >
          <HiCheck className="h-5 w-5" aria-hidden="true" />
          {t('clubInvite.accept', 'Accept')}
        </button>
      </div>
    </section>
  );
}

const ClubInvitationsCard: React.FC = () => {
  const { t } = useTranslation();
  const { items } = useMyClubInvitations();
  const [notice, setNotice] = useState<string | null>(null);
  if (items.length === 0 && !notice) return null;
  return (
    <div className="flex flex-col gap-2.5" data-testid="club-invitations">
      {notice && (
        <div role="status" className="s1-list flex items-center gap-3 px-4 py-3" data-testid="club-invitation-notice">
          <HiCheck className="h-5 w-5 flex-shrink-0 text-win" aria-hidden="true" />
          <p className="min-w-0 flex-1 text-[15px] leading-snug text-ink">{notice}</p>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className={`s1-ghost h-11 flex-shrink-0 rounded-full px-4 text-[14px] font-semibold ${FOCUS}`}
          >
            {t('common.ok', 'OK')}
          </button>
        </div>
      )}
      {items.map((inv) => (
        <InvitationCard
          key={inv.id}
          invitation={inv}
          onDone={(accepted) =>
            setNotice(
              accepted
                ? t('clubInvite.accepted', 'You now coach {{team}} ({{club}}).', { team: inv.teamName, club: inv.clubName })
                : t('clubInvite.declined', 'Invitation declined.'),
            )
          }
        />
      ))}
    </div>
  );
};

export default ClubInvitationsCard;
