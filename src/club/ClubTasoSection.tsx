'use client';

import React, { useState } from 'react';
import type { TFunction } from 'i18next';
import {
  HiOutlineLink,
  HiOutlineLinkSlash,
  HiOutlineArrowPath,
  HiOutlineExclamationTriangle,
  HiOutlineBeaker,
  HiOutlineClock,
} from 'react-icons/hi2';
import { useClubTasoActions, useClubTasoStatus } from '@/club/useClubTaso';
import { clubTasoErrorText } from '@/club/clubActionText';
import type { ClubTasoError, ClubTasoResult } from '@/club/clubTaso';
import type { ClubTasoStatus } from '@/types/club';

/**
 * "Taso-yhteys" in Seuran hallinta (club-layer-plan.md 3.1 step 4, 3.5, 6.1),
 * the club user's view of the club's Taso key and sync:
 * - no key: paste the club's key; the server checks it belongs to this club
 *   before storing it, and it is never shown again;
 * - a key: who saved it and when, the last sync (time, outcome, counts),
 *   "Hae nyt" (once per 10 minutes), replace or remove the key;
 * - the daily schedule is shown as coming (not wired yet);
 * - staging's mock mode says plainly that the data is fictional.
 * A paused club shows the state only (no action).
 */

const PILL = 'inline-flex h-7 flex-shrink-0 items-center rounded-full px-3 text-[13px] font-semibold';
const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action';
const INPUT =
  'h-12 w-full rounded-[14px] border border-white/[0.08] bg-[#0b1222] px-4 text-[16px] text-ink placeholder:text-ink-3/60 focus:border-action/60 focus:outline-none';

const when = (iso: string | null, locale: string) =>
  iso
    ? new Date(iso).toLocaleString(locale, { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : '';

function statePill(status: ClubTasoStatus, t: TFunction) {
  if (!status.connected) return { label: t('clubTaso.state.notConnected', 'Not connected'), cls: 'bg-white/[0.06] text-ink-2' };
  if (status.state === 'key_rejected') return { label: t('clubTaso.state.rejected', 'Key rejected'), cls: 'bg-red-500/15 text-red-300' };
  if (status.state === 'unavailable') return { label: t('clubTaso.state.unavailable', 'Taso not answering'), cls: 'bg-action/15 text-action' };
  return { label: t('clubTaso.state.connected', 'Connected'), cls: 'bg-win/15 text-win' };
}

function lastRunText(status: ClubTasoStatus, t: TFunction, locale: string): string {
  const run = status.lastRun;
  if (!run) return t('clubTaso.neverSynced', 'Not fetched yet. Press "Fetch now".');
  const at = when(run.finishedAt ?? run.startedAt, locale);
  switch (run.outcome) {
    case 'ok':
    case 'partial':
      return t('clubTaso.lastRunOk', 'Fetched {{when}} · {{fixtures}} matches and {{players}} players stored', {
        when: at,
        fixtures: status.fixtures,
        players: status.players,
      });
    case 'key_rejected':
      return t('clubTaso.lastRunRejected', 'Fetch {{when}} failed: Taso rejected the key.', { when: at });
    case null:
      return t('clubTaso.lastRunRunning', 'Fetching…');
    default:
      return t('clubTaso.lastRunFailed', 'Fetch {{when}} failed: Taso did not answer. The earlier data is kept.', { when: at });
  }
}

const ClubTasoSection: React.FC<{ clubId: string; canManage: boolean; locale: string; t: TFunction }> = ({ clubId, canManage, locale, t }) => {
  const { status, load, refetch } = useClubTasoStatus(clubId);
  const actions = useClubTasoActions(clubId);
  const [editing, setEditing] = useState(false);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState<'key' | 'sync' | 'remove' | null>(null);
  const [error, setError] = useState<ClubTasoError | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const run = async <T extends ClubTasoResult<unknown>>(kind: 'key' | 'sync' | 'remove', action: () => Promise<T>): Promise<T> => {
    setBusy(kind);
    setError(null);
    setNotice(null);
    const r = await action();
    setBusy(null);
    const answer: ClubTasoResult<unknown> = r;
    if (!answer.ok) setError(answer.error);
    return r;
  };

  const saveKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await run('key', () => actions.setKey(key));
    if (r.ok) {
      setKey('');
      setEditing(false);
      setNotice(t('clubTaso.keySaved', 'Key saved. Press "Fetch now" to fetch the teams, matches and players.'));
    }
  };

  const syncNow = async () => {
    const r = await run('sync', actions.syncNow);
    if (r.ok) {
      setNotice(
        t('clubTaso.syncDone', 'Fetched: {{fixtures}} matches and {{players}} players changed.', {
          fixtures: r.summary.fixturesChanged,
          players: r.summary.playersChanged,
        }),
      );
    }
  };

  const remove = async () => {
    const r = await run('remove', actions.removeKey);
    if (r.ok) setConfirmRemove(false);
  };

  const pill = status ? statePill(status, t) : null;
  const mock = status?.lastRun?.mock === true;
  const showForm = canManage && status?.linked && (!status.connected || editing);

  return (
    <section aria-labelledby="club-admin-taso" className="s1-list flex flex-col gap-3 px-4 py-3.5" data-testid="club-admin-taso">
      <div className="flex items-start gap-3.5">
        {status?.connected ? (
          <HiOutlineLink className="mt-0.5 h-[22px] w-[22px] flex-shrink-0 text-ink-2" aria-hidden="true" />
        ) : (
          <HiOutlineLinkSlash className="mt-0.5 h-[22px] w-[22px] flex-shrink-0 text-ink-2" aria-hidden="true" />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <h3 id="club-admin-taso" className="text-base font-semibold text-ink">{t('clubAdmin.tasoLabel', 'Taso connection')}</h3>
            {pill && (
              <span className={`${PILL} ${pill.cls}`} data-testid="club-admin-taso-state">
                {pill.label}
              </span>
            )}
          </div>
          {load === 'loading' && <p className="mt-1 text-[13px] text-ink-3">{t('clubAdmin.loading', 'Loading…')}</p>}
          {load === 'error' && (
            <p className="mt-1 text-[13px] text-ink-3" role="status">
              {t('clubTaso.loadFailed', "Couldn't load the Taso connection.")}{' '}
              <button type="button" onClick={refetch} className={`font-semibold text-action underline ${FOCUS}`}>
                {t('clubAdmin.retry', 'Try again')}
              </button>
            </p>
          )}
          {status && !status.linked && (
            <p className="mt-1 text-[13px] leading-snug text-ink-3" data-testid="club-taso-not-linked">
              {t('clubTaso.notLinked', "The club's Taso club id is not set yet. MatchOps adds it once the club has been verified; then the key can be added.")}
            </p>
          )}
          {status?.linked && !status.connected && (
            <p className="mt-1 text-[13px] leading-snug text-ink-3">
              {t('clubAdmin.tasoNotConnectedSub', "The club's Taso key has not been added. Matches and players come from Taso only after that.")}
            </p>
          )}
          {status?.connected && (
            <div className="mt-1 flex flex-col gap-0.5 text-[13px] leading-snug text-ink-3">
              <p data-testid="club-taso-key-set">
                {status.setBy
                  ? t('clubTaso.keySetBy', 'Key saved {{when}} by {{who}}', { when: when(status.setAt, locale), who: status.setBy })
                  : t('clubTaso.keySetAt', 'Key saved {{when}}', { when: when(status.setAt, locale) })}
              </p>
              <p className="text-ink-2" data-testid="club-taso-last-run">{lastRunText(status, t, locale)}</p>
              <p className="flex items-center gap-1.5">
                <HiOutlineClock className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
                {t('clubTaso.schedule', 'Automatic nightly fetch: coming later. Until then, fetch by hand.')}
              </p>
            </div>
          )}
        </div>
      </div>

      {mock && (
        <p className="flex items-start gap-2 rounded-[14px] bg-white/[0.04] px-3 py-2 text-[13px] leading-snug text-ink-2" data-testid="club-taso-mock">
          <HiOutlineBeaker className="mt-0.5 h-4 w-4 flex-shrink-0 text-action" aria-hidden="true" />
          {t('clubTaso.mock', 'Test mode: the matches and players are made up. Taso is not contacted.')}
        </p>
      )}

      {status?.connected && status.state === 'key_rejected' && (
        <p className="flex items-start gap-2 text-[13px] leading-snug text-red-300" role="status">
          <HiOutlineExclamationTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
          {t('clubTaso.rejectedHelp', 'Taso no longer accepts the key. Create a new key in Taso and save it here. Coaches keep the data fetched so far.')}
        </p>
      )}

      {showForm && (
        <form onSubmit={saveKey} className="flex flex-col gap-2" data-testid="club-taso-key-form">
          <label className="block">
            <span className="mb-1.5 block text-[14px] font-semibold text-ink-2">
              {status?.connected ? t('clubTaso.newKeyLabel', 'New Taso key') : t('clubTaso.keyLabel', "The club's Taso key")}
            </span>
            <input
              type="password"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={key}
              onChange={(e) => {
                setKey(e.target.value);
                if (error) setError(null);
              }}
              placeholder={t('clubTaso.keyPlaceholder', 'Paste the key from Taso')}
              className={INPUT}
              data-testid="club-taso-key-input"
            />
          </label>
          <p className="text-[13px] leading-snug text-ink-3">
            {t('clubTaso.keyHint', "The key is checked against Taso and stored encrypted on the server. Nobody can see it after saving, not even you. Only the fields listed in the club's data list are read.")}
          </p>
          <div className="flex gap-2.5">
            {status?.connected && (
              <button type="button" onClick={() => { setEditing(false); setKey(''); setError(null); }} className={`s1-ghost h-11 flex-1 rounded-full text-[15px] font-semibold ${FOCUS}`}>
                {t('common.cancel', 'Cancel')}
              </button>
            )}
            <button
              type="submit"
              disabled={busy !== null || key.trim() === ''}
              className={`s1-primary h-11 flex-1 rounded-full text-[15px] font-bold disabled:opacity-50 ${FOCUS}`}
              data-testid="club-taso-save-key"
            >
              {busy === 'key' ? t('clubTaso.checking', 'Checking…') : t('clubTaso.saveKey', 'Save key')}
            </button>
          </div>
        </form>
      )}

      {canManage && status?.connected && !editing && (
        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={syncNow}
            disabled={busy !== null}
            className={`s1-primary flex h-11 flex-1 items-center justify-center gap-2 rounded-full px-5 text-[15px] font-bold disabled:opacity-50 ${FOCUS}`}
            data-testid="club-taso-sync"
          >
            <HiOutlineArrowPath className={`h-5 w-5 ${busy === 'sync' ? 'animate-spin' : ''}`} aria-hidden="true" />
            {busy === 'sync' ? t('clubTaso.syncing', 'Fetching…') : t('clubTaso.syncNow', 'Fetch now')}
          </button>
          <button type="button" onClick={() => setEditing(true)} disabled={busy !== null} className={`s1-ghost h-11 rounded-full px-4 text-[14px] font-semibold disabled:opacity-50 ${FOCUS}`} data-testid="club-taso-replace">
            {t('clubTaso.replaceKey', 'Replace key')}
          </button>
          <button type="button" onClick={() => setConfirmRemove(true)} disabled={busy !== null} className={`s1-ghost h-11 rounded-full px-4 text-[14px] font-semibold text-ink-2 disabled:opacity-50 ${FOCUS}`} data-testid="club-taso-remove">
            {t('clubTaso.removeKey', 'Remove key')}
          </button>
        </div>
      )}

      {confirmRemove && (
        <div role="alertdialog" aria-labelledby="club-taso-remove-title" className="rounded-[14px] border border-white/10 bg-surface-2 px-3.5 py-3" data-testid="club-taso-remove-confirm">
          <p id="club-taso-remove-title" className="text-[14px] font-semibold text-ink">{t('clubTaso.removeTitle', 'Remove the Taso key?')}</p>
          <p className="mt-0.5 text-[13px] leading-snug text-ink-3">
            {t('clubTaso.removeBody', 'Fetching from Taso stops. The matches and players fetched so far stay visible to the coaches.')}
          </p>
          <div className="mt-2.5 flex gap-2.5">
            <button type="button" onClick={() => setConfirmRemove(false)} className={`s1-ghost h-11 flex-1 rounded-full text-[14px] font-semibold ${FOCUS}`}>
              {t('common.cancel', 'Cancel')}
            </button>
            <button type="button" onClick={remove} disabled={busy !== null} className={`h-11 flex-1 rounded-full bg-red-500/20 text-[14px] font-bold text-red-200 disabled:opacity-50 ${FOCUS}`} data-testid="club-taso-remove-yes">
              {t('clubTaso.removeYes', 'Remove')}
            </button>
          </div>
        </div>
      )}

      {(error || notice) && (
        <p role={error ? 'alert' : 'status'} className={`text-[14px] ${error ? 'text-red-300' : 'text-win'}`} data-testid={error ? 'club-taso-error' : 'club-taso-notice'}>
          {error ? clubTasoErrorText(error, t) : notice}
        </p>
      )}
    </section>
  );
};

export default ClubTasoSection;
