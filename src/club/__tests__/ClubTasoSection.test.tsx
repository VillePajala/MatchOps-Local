/**
 * "Taso-yhteys" in Seuran hallinta (club-layer-plan.md 3.1 / 3.5 / 6.1): the
 * club user's key, "Fetch now" and the last sync. The key is typed once and
 * never shown again.
 */
import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { TFunction } from 'i18next';
import ClubTasoSection from '@/club/ClubTasoSection';
import type { ClubTasoStatus } from '@/types/club';

const t = ((key: string, fallback?: string, options?: Record<string, unknown>) => {
  const text = fallback || key;
  if (!options) return text;
  return text.replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String(options[name] ?? ''));
}) as unknown as TFunction;

let mockStatus: ClubTasoStatus | null;
let mockLoad: 'idle' | 'loading' | 'ready' | 'error' = 'ready';
const mockRefetch = jest.fn();
const mockActions = { setKey: jest.fn(), removeKey: jest.fn(), syncNow: jest.fn() };
jest.mock('@/club/useClubTaso', () => ({
  useClubTasoStatus: () => ({ status: mockStatus, load: mockLoad, refetch: mockRefetch }),
  useClubTasoActions: () => mockActions,
}));

const base: ClubTasoStatus = {
  role: 'admin', connected: false, state: null, lastOkAt: null, setAt: null, setBy: null, linked: true, lastRun: null, fixtures: 0, players: 0,
};
const connected: ClubTasoStatus = {
  ...base,
  connected: true,
  state: 'ok',
  setAt: '2026-12-04T10:00:00Z',
  setBy: 'Demo Valmentaja',
  lastOkAt: '2026-12-04T10:01:00Z',
  lastRun: { startedAt: '2026-12-04T10:00:30Z', finishedAt: '2026-12-04T10:01:00Z', outcome: 'ok', teams: 2, fixturesChanged: 25, playersChanged: 16, mock: true },
  fixtures: 25,
  players: 16,
};

const renderSection = (canManage = true) => render(<ClubTasoSection clubId="c1" canManage={canManage} locale="fi" t={t} />);

beforeEach(() => {
  jest.clearAllMocks();
  mockStatus = base;
  mockLoad = 'ready';
  mockActions.setKey.mockResolvedValue({ ok: true, mock: false });
  mockActions.removeKey.mockResolvedValue({ ok: true });
  mockActions.syncNow.mockResolvedValue({ ok: true, summary: { outcome: 'ok', teams: 2, fixturesChanged: 3, playersChanged: 1, mock: false } });
});

describe('ClubTasoSection', () => {
  /** @critical the key is entered as a password field and never shown back. */
  it('no key: the club user pastes it; the field is cleared after saving', async () => {
    renderSection();
    expect(screen.getByTestId('club-admin-taso-state')).toHaveTextContent('Not connected');
    const input = screen.getByTestId('club-taso-key-input');
    expect(input).toHaveAttribute('type', 'password');
    expect(input).toHaveAttribute('autocomplete', 'off');
    expect(screen.getByTestId('club-taso-save-key')).toBeDisabled();
    fireEvent.change(input, { target: { value: 'SECRET-KEY' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('club-taso-save-key'));
    });
    expect(mockActions.setKey).toHaveBeenCalledWith('SECRET-KEY');
    expect(screen.getByTestId('club-taso-notice')).toHaveTextContent('Key saved');
    expect(document.body.textContent).not.toContain('SECRET-KEY');
  });

  it('a refused key keeps the form with a plain reason', async () => {
    mockActions.setKey.mockResolvedValue({ ok: false, error: 'wrong_club' });
    renderSection();
    fireEvent.change(screen.getByTestId('club-taso-key-input'), { target: { value: 'OTHER' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('club-taso-save-key'));
    });
    expect(screen.getByTestId('club-taso-error')).toHaveTextContent('another club');
    expect(screen.getByTestId('club-taso-key-form')).toBeInTheDocument();
  });

  it('an unlinked club cannot add a key yet', () => {
    mockStatus = { ...base, linked: false };
    renderSection();
    expect(screen.getByTestId('club-taso-not-linked')).toBeInTheDocument();
    expect(screen.queryByTestId('club-taso-key-form')).not.toBeInTheDocument();
  });

  it('connected: who saved it, the last fetch, the schedule note and the mock note', () => {
    mockStatus = connected;
    renderSection();
    expect(screen.getByTestId('club-admin-taso-state')).toHaveTextContent('Connected');
    expect(screen.getByTestId('club-taso-key-set')).toHaveTextContent('Demo Valmentaja');
    expect(screen.getByTestId('club-taso-last-run')).toHaveTextContent('25 matches and 16 players stored');
    expect(screen.getByText(/Automatic nightly fetch/)).toBeInTheDocument();
    expect(screen.getByTestId('club-taso-mock')).toBeInTheDocument();
    expect(screen.queryByTestId('club-taso-key-form')).not.toBeInTheDocument();
  });

  it('"Fetch now" runs a sync and reports the counts; a refusal is explained', async () => {
    mockStatus = connected;
    renderSection();
    await act(async () => {
      fireEvent.click(screen.getByTestId('club-taso-sync'));
    });
    expect(mockActions.syncNow).toHaveBeenCalled();
    expect(screen.getByTestId('club-taso-notice')).toHaveTextContent('3 matches and 1 players changed');
    mockActions.syncNow.mockResolvedValue({ ok: false, error: 'too_soon' });
    await act(async () => {
      fireEvent.click(screen.getByTestId('club-taso-sync'));
    });
    expect(screen.getByTestId('club-taso-error')).toHaveTextContent('after 10 minutes');
  });

  it('replace and remove the key (remove asks first)', async () => {
    mockStatus = connected;
    renderSection();
    fireEvent.click(screen.getByTestId('club-taso-replace'));
    expect(screen.getByTestId('club-taso-key-form')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Cancel'));
    fireEvent.click(screen.getByTestId('club-taso-remove'));
    expect(mockActions.removeKey).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByTestId('club-taso-remove-yes'));
    });
    expect(mockActions.removeKey).toHaveBeenCalled();
    expect(screen.queryByTestId('club-taso-remove-confirm')).not.toBeInTheDocument();
  });

  it('a rejected key says what to do', () => {
    mockStatus = { ...connected, state: 'key_rejected', lastRun: { ...connected.lastRun!, outcome: 'key_rejected', mock: false } };
    renderSection();
    expect(screen.getByTestId('club-admin-taso-state')).toHaveTextContent('Key rejected');
    expect(screen.getByText(/no longer accepts the key/)).toBeInTheDocument();
    expect(screen.getByTestId('club-taso-last-run')).toHaveTextContent('Taso rejected the key');
  });

  it('a paused club shows the state only', () => {
    mockStatus = connected;
    renderSection(false);
    expect(screen.queryByTestId('club-taso-sync')).not.toBeInTheDocument();
    expect(screen.queryByTestId('club-taso-remove')).not.toBeInTheDocument();
    mockStatus = base;
  });

  it('a failed load offers a retry', () => {
    mockStatus = null;
    mockLoad = 'error';
    renderSection();
    fireEvent.click(screen.getByText('Try again'));
    expect(mockRefetch).toHaveBeenCalled();
  });
});
