/**
 * "Tapahtumat" (migration 076): the club event log in Seuran hallinta.
 */
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { TFunction } from 'i18next';
import ClubEventsSection, { clubEventText } from '@/club/ClubEventsSection';
import type { ClubEvent } from '@/types/club';

const t = ((key: string, fallback?: string, options?: Record<string, unknown>) => {
  const text = fallback || key;
  if (!options) return text;
  return text.replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String(options[name] ?? ''));
}) as unknown as TFunction;

let mockEvents: { items: ClubEvent[]; status: 'idle' | 'loading' | 'ready' | 'error'; refetch: jest.Mock };
jest.mock('@/club/useClubInvitations', () => ({ useClubEvents: () => mockEvents }));

const ev = (over: Partial<ClubEvent>): ClubEvent => ({
  id: 'e', at: '2026-12-04T10:00:00Z', kind: 'key_added', byOperator: false, bySystem: false,
  actorName: 'Demo Valmentaja', teamName: 'P2015', targetName: 'Aino', sync: null, link: null, ...over,
});

beforeEach(() => {
  mockEvents = { items: [], status: 'ready', refetch: jest.fn() };
});

describe('clubEventText', () => {
  it.each<[Partial<ClubEvent>, string]>([
    [{ kind: 'key_added' }, 'Demo Valmentaja added the Taso key'],
    [{ kind: 'key_changed' }, 'Demo Valmentaja replaced the Taso key'],
    [{ kind: 'key_removed' }, 'Demo Valmentaja removed the Taso key'],
    [{ kind: 'coach_invited', targetName: 'a@example.com' }, 'Demo Valmentaja invited a@example.com to P2015'],
    [{ kind: 'invitation_accepted' }, 'Aino accepted the invitation to P2015'],
    [{ kind: 'invitation_declined' }, 'Aino declined the invitation to P2015'],
    [{ kind: 'invitation_cancelled' }, 'Demo Valmentaja cancelled the invitation of Aino (P2015)'],
    [{ kind: 'invitation_expired', bySystem: true }, 'The invitation of Aino expired (P2015)'],
    [{ kind: 'coach_added', byOperator: true }, 'Aino was added as a coach of P2015'],
    [{ kind: 'coach_removed' }, 'Demo Valmentaja removed Aino from P2015'],
    [
      { kind: 'team_linked', link: { mode: 'forward', players: 12, games: 1, plans: 0, sessions: 0, fixtureLinks: 1 } },
      'Demo Valmentaja linked an own team to P2015 (from now on)',
    ],
    [
      { kind: 'team_linked', link: { mode: 'history', players: 12, games: 30, plans: 2, sessions: 5, fixtureLinks: 8 } },
      'Demo Valmentaja linked an own team to P2015 and moved its history: 30 games, 12 players',
    ],
    [{ kind: 'coach_left' }, 'Aino left P2015'],
    [{ kind: 'request_made' }, 'Aino asked to join P2015'],
    [{ kind: 'request_approved' }, 'Demo Valmentaja approved the request of Aino (P2015)'],
    [{ kind: 'request_rejected' }, 'Demo Valmentaja rejected the request of Aino (P2015)'],
    [{ kind: 'request_withdrawn' }, 'Aino withdrew the request (P2015)'],
  ])('%j', (over, text) => {
    expect(clubEventText(ev(over), t)).toBe(text);
  });

  it('sync runs: counts when it worked, the reason when not; nightly vs by hand', () => {
    const sync = { trigger: 'schedule' as const, outcome: 'ok' as const, errorKind: null, fixturesChanged: 3, playersChanged: 1, mock: true };
    expect(clubEventText(ev({ kind: 'sync_run', bySystem: true, sync }), t)).toBe('Taso fetch (nightly): 3 matches and 1 players changed');
    expect(clubEventText(ev({ kind: 'sync_run', sync: { ...sync, trigger: 'club_user', outcome: 'key_rejected' } }), t)).toBe(
      'Taso fetch failed (by hand): Taso rejected the key',
    );
    expect(clubEventText(ev({ kind: 'sync_run', sync: { ...sync, outcome: 'unavailable' } }), t)).toContain('Taso did not answer');
  });

  it('a person or team that is gone reads as removed; MatchOps for the system', () => {
    expect(clubEventText(ev({ kind: 'coach_removed', actorName: null, targetName: null, teamName: null }), t)).toBe(
      'a removed user removed a removed user from a removed team',
    );
    expect(clubEventText(ev({ kind: 'key_removed', byOperator: true, actorName: null }), t)).toBe('MatchOps removed the Taso key');
  });
});

describe('ClubEventsSection', () => {
  it('lists events newest first as given, folded after 8', () => {
    mockEvents.items = Array.from({ length: 10 }, (_, i) => ev({ id: `e${i}` }));
    render(<ClubEventsSection clubId="c1" locale="fi" t={t} />);
    expect(screen.getAllByTestId('club-event')).toHaveLength(8);
    fireEvent.click(screen.getByTestId('club-events-more'));
    expect(screen.getAllByTestId('club-event')).toHaveLength(10);
    expect(screen.getByText('Events are kept for 12 months.')).toBeInTheDocument();
  });

  it('marks test data and failed runs', () => {
    mockEvents.items = [ev({ kind: 'sync_run', sync: { trigger: 'schedule', outcome: 'unavailable', errorKind: 'taso_unavailable', fixturesChanged: 0, playersChanged: 0, mock: true } })];
    render(<ClubEventsSection clubId="c1" locale="fi" t={t} />);
    expect(screen.getByTestId('club-event')).toHaveTextContent('test data');
    expect(screen.getByText(/Taso fetch failed/)).toHaveClass('text-red-300');
  });

  it('empty, loading and error states', () => {
    const { unmount } = render(<ClubEventsSection clubId="c1" locale="fi" t={t} />);
    expect(screen.getByTestId('club-events-empty')).toBeInTheDocument();
    unmount();
    mockEvents.status = 'error';
    render(<ClubEventsSection clubId="c1" locale="fi" t={t} />);
    fireEvent.click(screen.getByText('Try again'));
    expect(mockEvents.refetch).toHaveBeenCalled();
  });
});
