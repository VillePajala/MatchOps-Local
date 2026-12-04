'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiCheck, HiOutlineEnvelope, HiOutlineUserMinus } from 'react-icons/hi2';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useHardwareBackSubLevel } from '@/hooks/useModalHardwareBack';
import { isPlausibleEmail, type ClubActionError, type ClubActionResult } from '@/club/clubActions';
import { clubActionErrorText } from '@/club/clubActionText';
import type { TasoOfficialSuggestion } from '@/types/club';

/**
 * The bottom sheets over "Seuran hallinta" (club-layer-plan.md 3.2 / 3.4):
 * invite a coach to a team, and confirm removing a coach. The action itself
 * is the caller's (useClubActions); the sheets own only the form and the
 * answer.
 */

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action';
const INPUT =
  'h-12 w-full rounded-[14px] border bg-[#0b1222] px-4 text-[16px] text-ink placeholder:text-ink-3/60 focus:outline-none';

function Sheet({ labelledBy, testId, onClose, children }: { labelledBy: string; testId: string; onClose: () => void; children: React.ReactNode }) {
  useEscapeToClose(true, onClose);
  useHardwareBackSubLevel(true, onClose);
  return (
    <div className="fixed inset-0 z-[61] flex items-end justify-center bg-[rgb(2_6_23/0.6)] sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        data-testid={testId}
        className="s1-sheet max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-[28px] px-5 pt-5 pb-[max(20px,env(safe-area-inset-bottom))] font-ui text-ink sm:rounded-[24px]"
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}

function useMounted() {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return mounted;
}

export function InviteCoachSheet({
  teamName,
  suggestions = [],
  onInvite,
  onClose,
}: {
  teamName: string;
  /**
   * Taso's officials of the team (names + roles only, part 4): tapping one
   * fills the name. Only a suggestion - the club user always types or
   * confirms the email (plan 3.2, Q8).
   */
  suggestions?: TasoOfficialSuggestion[];
  onInvite: (email: string, name: string | null) => Promise<ClubActionResult>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ClubActionError | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const mounted = useMounted();

  const canSubmit = !busy && isPlausibleEmail(email);
  const submit = useCallback(
    async (e?: React.FormEvent) => {
      e?.preventDefault();
      if (!isPlausibleEmail(email)) {
        setError('invalid_email');
        emailRef.current?.focus();
        return;
      }
      if (busy) return;
      setBusy(true);
      setError(null);
      const result = await onInvite(email, name.trim() || null);
      if (!mounted.current) return;
      setBusy(false);
      if (result.ok) setSentTo(email.trim().toLowerCase());
      else {
        setError(result.error);
        emailRef.current?.focus();
      }
    },
    [busy, email, name, onInvite, mounted],
  );

  return (
    <Sheet labelledBy="club-invite-title" testId="club-invite-sheet" onClose={onClose}>
      {sentTo ? (
        <div className="flex flex-col items-center gap-4 py-2 text-center" role="status" data-testid="club-invite-sent">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-action/15 text-action">
            <HiCheck className="h-7 w-7" aria-hidden="true" />
          </span>
          <h3 id="club-invite-title" className="font-display text-[24px] font-extrabold leading-tight">
            {t('clubAdmin.invite.sentTitle', 'Invitation saved')}
          </h3>
          <p className="text-[15px] leading-snug text-ink-2">
            {t('clubAdmin.invite.sentBody', '{{email}} sees the invitation in MatchOps after signing in with this email address. It is valid for 14 days.', { email: sentTo })}
          </p>
          <button type="button" onClick={onClose} className={`s1-primary h-12 w-full rounded-full text-[16px] font-bold ${FOCUS}`} data-testid="club-invite-done">
            {t('clubAdmin.invite.done', 'Done')}
          </button>
        </div>
      ) : (
        <form onSubmit={submit} noValidate>
          <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-ink-3">{teamName}</p>
          <h3 id="club-invite-title" className="mt-0.5 flex items-center gap-2.5 font-display text-[26px] font-extrabold leading-tight">
            <HiOutlineEnvelope className="h-6 w-6 flex-shrink-0 text-ink-3" aria-hidden="true" />
            {t('clubAdmin.invite.title', 'Invite a coach')}
          </h3>
          <label className="mt-4 block">
            <span className="mb-1.5 block text-[14px] font-semibold text-ink-2">{t('clubAdmin.invite.emailLabel', 'Email')}</span>
            <input
              ref={emailRef}
              autoFocus
              type="email"
              inputMode="email"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (error) setError(null);
              }}
              placeholder={t('clubAdmin.invite.emailPlaceholder', 'coach@example.com')}
              aria-invalid={error ? true : undefined}
              aria-describedby="club-invite-error"
              className={`${INPUT} ${error ? 'border-red-400/70' : 'border-white/[0.08] focus:border-action/60'}`}
              data-testid="club-invite-email"
            />
          </label>
          <label className="mt-3 block">
            <span className="mb-1.5 block text-[14px] font-semibold text-ink-2">
              {t('clubAdmin.invite.nameLabel', 'Name')} <span className="font-normal text-ink-3">{t('clubAdmin.invite.optional', '(optional)')}</span>
            </span>
            <input
              value={name}
              maxLength={80}
              autoComplete="off"
              onChange={(e) => setName(e.target.value)}
              placeholder={t('clubAdmin.invite.namePlaceholder', 'First and last name')}
              className={`${INPUT} border-white/[0.08] focus:border-action/60`}
              data-testid="club-invite-name"
            />
          </label>
          {suggestions.length > 0 && (
            <div className="mt-2.5" data-testid="club-invite-suggestions">
              <p className="mb-1.5 text-[13px] text-ink-3">{t('clubAdmin.invite.suggestions', 'In Taso for this team:')}</p>
              <div className="flex flex-wrap gap-2">
                {suggestions.map((o) => (
                  <button
                    key={`${o.name}|${o.role ?? ''}`}
                    type="button"
                    onClick={() => setName(o.name)}
                    aria-pressed={name.trim() === o.name}
                    className={`min-h-11 rounded-full border px-3.5 py-1.5 text-left text-[14px] leading-tight ${
                      name.trim() === o.name ? 'border-action/60 bg-action/15 text-ink' : 'border-white/[0.1] text-ink-2'
                    } ${FOCUS}`}
                    data-testid="club-invite-suggestion"
                  >
                    <span className="font-semibold">{o.name}</span>
                    {o.role && <span className="block text-[12px] text-ink-3">{o.role}</span>}
                  </button>
                ))}
              </div>
            </div>
          )}
          <p className="mt-3 text-[13px] leading-snug text-ink-3">
            {t(
              'clubAdmin.invite.hint',
              'The coach sees the invitation in MatchOps after signing in or creating an account with this email. No email is sent yet: let the coach know.',
            )}
          </p>
          <p id="club-invite-error" role="alert" className="min-h-[24px] pt-2 text-[14px] text-red-300" data-testid="club-invite-error">
            {error ? clubActionErrorText(error, t) : ''}
          </p>
          <div className="mt-1 flex gap-3">
            <button type="button" onClick={onClose} className={`s1-ghost h-12 flex-1 rounded-full text-[16px] font-semibold ${FOCUS}`}>
              {t('common.cancel', 'Cancel')}
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              aria-disabled={!canSubmit}
              className={`s1-primary h-12 flex-1 rounded-full text-[16px] font-bold disabled:opacity-50 ${FOCUS}`}
              data-testid="club-invite-submit"
            >
              {busy ? t('clubAdmin.invite.sending', 'Inviting…') : t('clubAdmin.invite.submit', 'Invite')}
            </button>
          </div>
        </form>
      )}
    </Sheet>
  );
}

export function RemoveCoachSheet({
  coachLabel,
  teamName,
  onRemove,
  onClose,
}: {
  coachLabel: string;
  teamName: string;
  onRemove: () => Promise<ClubActionResult>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ClubActionError | null>(null);
  const mounted = useMounted();

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await onRemove();
    if (!mounted.current) return;
    setBusy(false);
    if (result.ok) onClose();
    else setError(result.error);
  };

  return (
    <Sheet labelledBy="club-remove-title" testId="club-remove-sheet" onClose={onClose}>
      <h3 id="club-remove-title" className="flex items-center gap-2.5 font-display text-[24px] font-extrabold leading-tight">
        <HiOutlineUserMinus className="h-6 w-6 flex-shrink-0 text-ink-3" aria-hidden="true" />
        {t('clubAdmin.remove.title', 'Remove {{coach}} from {{team}}?', { coach: coachLabel, team: teamName })}
      </h3>
      <p className="mt-2 text-[15px] leading-snug text-ink-2">
        {t(
          'clubAdmin.remove.body',
          "The coach loses access to the team's data at once. The team's games, players and plans stay with the team.",
        )}
      </p>
      <p role="alert" className="min-h-[24px] pt-2 text-[14px] text-red-300" data-testid="club-remove-error">
        {error ? clubActionErrorText(error, t) : ''}
      </p>
      <div className="mt-1 flex gap-3">
        <button type="button" onClick={onClose} className={`s1-ghost h-12 flex-1 rounded-full text-[16px] font-semibold ${FOCUS}`}>
          {t('common.cancel', 'Cancel')}
        </button>
        <button
          type="button"
          onClick={confirm}
          disabled={busy}
          className={`h-12 flex-1 rounded-full bg-red-500/90 text-[16px] font-bold text-white disabled:opacity-50 ${FOCUS}`}
          data-testid="club-remove-confirm"
        >
          {t('clubAdmin.remove.confirm', 'Remove')}
        </button>
      </div>
    </Sheet>
  );
}
