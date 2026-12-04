'use client';

import React, { useState } from 'react';
import type { TFunction } from 'i18next';
import { HiOutlineClock } from 'react-icons/hi2';
import { useClubEvents } from '@/club/useClubInvitations';
import type { ClubEvent } from '@/types/club';

/**
 * "Tapahtumat" in Seuran hallinta (migration 076, owner decision 2026-12-04):
 * the club's event log, newest first - the Taso key, invitations, requests,
 * removals and sync runs. Read-only; kept 12 months on the server. No player
 * data and nothing of the key is ever in it.
 */

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action';
/** Rows shown before "Show all". */
const COLLAPSED = 8;

const when = (iso: string, locale: string) =>
  new Date(iso).toLocaleString(locale, { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** The sentence for one event (exported for tests). */
export function clubEventText(e: ClubEvent, t: TFunction): string {
  const actor = e.bySystem || e.byOperator ? 'MatchOps' : e.actorName ?? t('clubEvents.removedUser', 'a removed user');
  const target = e.targetName ?? t('clubEvents.removedUser', 'a removed user');
  const team = e.teamName ?? t('clubEvents.removedTeam', 'a removed team');
  const v = { actor, target, team };
  switch (e.kind) {
    case 'key_added':
      return t('clubEvents.keyAdded', '{{actor}} added the Taso key', v);
    case 'key_changed':
      return t('clubEvents.keyChanged', '{{actor}} replaced the Taso key', v);
    case 'key_removed':
      return t('clubEvents.keyRemoved', '{{actor}} removed the Taso key', v);
    case 'coach_invited':
      return t('clubEvents.coachInvited', '{{actor}} invited {{target}} to {{team}}', v);
    case 'invitation_accepted':
      return t('clubEvents.invitationAccepted', '{{target}} accepted the invitation to {{team}}', v);
    case 'invitation_declined':
      return t('clubEvents.invitationDeclined', '{{target}} declined the invitation to {{team}}', v);
    case 'invitation_cancelled':
      return t('clubEvents.invitationCancelled', '{{actor}} cancelled the invitation of {{target}} ({{team}})', v);
    case 'invitation_expired':
      return t('clubEvents.invitationExpired', 'The invitation of {{target}} expired ({{team}})', v);
    case 'coach_added':
      return t('clubEvents.coachAdded', '{{target}} was added as a coach of {{team}}', v);
    case 'coach_removed':
      return t('clubEvents.coachRemoved', '{{actor}} removed {{target}} from {{team}}', v);
    case 'coach_left':
      return t('clubEvents.coachLeft', '{{target}} left {{team}}', v);
    case 'request_made':
      return t('clubEvents.requestMade', '{{target}} asked to join {{team}}', v);
    case 'request_approved':
      return t('clubEvents.requestApproved', '{{actor}} approved the request of {{target}} ({{team}})', v);
    case 'request_rejected':
      return t('clubEvents.requestRejected', '{{actor}} rejected the request of {{target}} ({{team}})', v);
    case 'request_withdrawn':
      return t('clubEvents.requestWithdrawn', '{{target}} withdrew the request ({{team}})', v);
    case 'sync_run': {
      const s = e.sync;
      const how = s?.trigger === 'schedule' ? t('clubEvents.syncNightly', 'nightly') : t('clubEvents.syncManual', 'by hand');
      if (s && (s.outcome === 'ok' || s.outcome === 'partial')) {
        return t('clubEvents.syncOk', 'Taso fetch ({{how}}): {{fixtures}} matches and {{players}} players changed', {
          how,
          fixtures: s.fixturesChanged,
          players: s.playersChanged,
        });
      }
      const reason =
        s?.outcome === 'key_rejected'
          ? t('clubEvents.reasonRejected', 'Taso rejected the key')
          : t('clubEvents.reasonUnavailable', 'Taso did not answer');
      return t('clubEvents.syncFailed', 'Taso fetch failed ({{how}}): {{reason}}', { how, reason });
    }
    case 'team_linked': {
      const l = e.link;
      if (l?.mode === 'history') {
        return t('clubEvents.teamLinkedHistory', '{{actor}} linked an own team to {{team}} and moved its history: {{games}} games, {{players}} players', {
          ...v,
          games: l.games,
          players: l.players,
        });
      }
      return t('clubEvents.teamLinked', '{{actor}} linked an own team to {{team}} (from now on)', v);
    }
    default:
      return '';
  }
}

const ClubEventsSection: React.FC<{ clubId: string; locale: string; t: TFunction }> = ({ clubId, locale, t }) => {
  const { items, status, refetch } = useClubEvents(clubId);
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? items : items.slice(0, COLLAPSED);
  return (
    <section aria-labelledby="club-admin-events" className="flex flex-col gap-2.5" data-testid="club-admin-events">
      <h3 id="club-admin-events" className="px-1 text-xs font-semibold uppercase tracking-[0.09em] text-ink-3">
        {t('clubEvents.title', 'Events')}
      </h3>
      <div className="s1-list px-4 py-1.5">
        {status === 'loading' && <p className="py-2.5 text-[14px] text-ink-3">{t('clubAdmin.loading', 'Loading…')}</p>}
        {status === 'error' && (
          <p className="py-2.5 text-[14px] text-ink-3" role="status">
            {t('clubEvents.loadFailed', "Couldn't load the events.")}{' '}
            <button type="button" onClick={refetch} className={`font-semibold text-action underline ${FOCUS}`}>
              {t('clubAdmin.retry', 'Try again')}
            </button>
          </p>
        )}
        {status === 'ready' && items.length === 0 && (
          <p className="py-2.5 text-[14px] text-ink-3" data-testid="club-events-empty">
            {t('clubEvents.empty', 'Nothing has happened yet.')}
          </p>
        )}
        {items.length > 0 && (
          <ul className="flex flex-col divide-y divide-hairline">
            {shown.map((e) => {
              const failed = e.kind === 'sync_run' && e.sync?.outcome !== 'ok' && e.sync?.outcome !== 'partial';
              return (
                <li key={e.id} className="flex items-start gap-3 py-2.5" data-testid="club-event">
                  <HiOutlineClock className="mt-0.5 h-4 w-4 flex-shrink-0 text-ink-3" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <p className={`break-words text-[14px] leading-snug ${failed ? 'text-red-300' : 'text-ink'}`}>{clubEventText(e, t)}</p>
                    <p className="text-[12px] text-ink-3">
                      <time dateTime={e.at}>{when(e.at, locale)}</time>
                      {e.sync?.mock ? ` · ${t('clubEvents.mock', 'test data')}` : ''}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {items.length > COLLAPSED && (
          <button type="button" onClick={() => setExpanded((x) => !x)} className={`h-11 w-full text-[14px] font-semibold text-action ${FOCUS}`} data-testid="club-events-more">
            {expanded ? t('clubFixtures.showLess', 'Show less') : t('clubFixtures.showAll', 'Show all ({{count}})', { count: items.length })}
          </button>
        )}
      </div>
      <p className="px-1 text-[12px] text-ink-3">{t('clubEvents.retention', 'Events are kept for 12 months.')}</p>
    </section>
  );
};

export default ClubEventsSection;
