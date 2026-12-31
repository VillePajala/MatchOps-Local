import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import GoalLogModal, { type GameEvent } from './GoalLogModal';
import { updateGameEvent } from '@/utils/savedGames';
import { Player } from '@/types';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n.test';
import { ToastProvider } from '@/contexts/ToastProvider';

// GoalLogModal.handleSaveGoal persists via the real updateGameEvent (IndexedDB),
// which isn't available in jsdom. Mock it so the edit round-trip test exercises
// the component logic without a real async storage write.
jest.mock('@/utils/savedGames', () => ({
  updateGameEvent: jest.fn().mockResolvedValue(true),
}));

const mockUpdateGameEvent = updateGameEvent as jest.Mock;

beforeEach(() => {
  mockUpdateGameEvent.mockReset();
  mockUpdateGameEvent.mockResolvedValue(true);
});

const players: Player[] = [
  { id: 'p1', name: 'John Doe', nickname: 'John', color: '#fff', isGoalie: false },
  { id: 'p2', name: 'Jane Smith', nickname: 'Jane', color: '#000', isGoalie: false },
];

const defaultGameEvents: GameEvent[] = [
  { id: 'goal-1', type: 'goal', time: 15, scorerId: 'p1', assisterId: 'p2' },
];

const renderModal = (props = {}) =>
  render(
    <I18nextProvider i18n={i18n}>
      <ToastProvider>
        <GoalLogModal
          isOpen={true}
          onClose={jest.fn()}
          onLogGoal={jest.fn()}
          onLogOpponentGoal={jest.fn()}
          availablePlayers={players}
          currentTime={30}
          currentGameId="game-1"
          gameEvents={defaultGameEvents}
          homeScore={1}
          awayScore={0}
          homeOrAway="home"
          onUpdateGameEvent={jest.fn()}
          onDeleteGameEvent={jest.fn()}
          onRecalculateScore={jest.fn()}
          {...props}
        />
      </ToastProvider>
    </I18nextProvider>
  );

describe('GoalLogModal', () => {
  /**
   * Review 7.L5/7.L8: the scorer list sorted by first name while the assister list
   * below it was unsorted, and both showed the name only.
   */
  it('lists scorers and assisters in the same last-name order, as "Name (nickname)"', () => {
    renderModal({
      availablePlayers: [
        { id: 'z', name: 'Aino Virta', nickname: 'Ainska' },
        { id: 'a', name: 'Bea Aalto' },
        { id: 'm', name: 'Cid Mäki' },
      ],
    });
    const optionsOf = (label: RegExp) =>
      Array.from((screen.getByLabelText(label) as HTMLSelectElement).options)
        .filter((o) => o.value && o.value !== '__unknown__')
        .map((o) => o.textContent);
    expect(optionsOf(/Scorer/i)).toEqual(['Bea Aalto', 'Cid Mäki', 'Aino Virta (Ainska)']);
    fireEvent.change(screen.getByLabelText(/Scorer/i), { target: { value: 'a' } });
    expect(optionsOf(/Assister/i)).toEqual(['Cid Mäki', 'Aino Virta (Ainska)']);
  });

  it('calls onLogGoal with selected scorer', () => {
    const onLogGoal = jest.fn();
    renderModal({ onLogGoal });

    fireEvent.change(screen.getByLabelText(/Scorer/i), { target: { value: 'p1' } });
    fireEvent.click(screen.getByRole('button', { name: /Log Goal/i }));

    expect(onLogGoal).toHaveBeenCalledWith('p1', undefined);
  });

  it('calls onLogOpponentGoal with current time', () => {
    const onLogOpponentGoal = jest.fn();
    renderModal({ onLogOpponentGoal });

    fireEvent.click(screen.getByText(/Opponent \+1/i));
    expect(onLogOpponentGoal).toHaveBeenCalledWith(30);
  });

  it('logs an Unknown-scorer goal with an undefined scorer', () => {
    const onLogGoal = jest.fn();
    renderModal({ onLogGoal });

    fireEvent.change(screen.getByLabelText(/Scorer/i), { target: { value: '__unknown__' } });
    fireEvent.click(screen.getByRole('button', { name: /Log Goal/i }));

    expect(onLogGoal).toHaveBeenCalledWith(undefined, undefined);
  });

  it('allows a known assister on an Unknown-scorer goal', () => {
    const onLogGoal = jest.fn();
    renderModal({ onLogGoal });

    fireEvent.change(screen.getByLabelText(/Scorer/i), { target: { value: '__unknown__' } });
    // Assister stays usable even though the scorer is unknown
    expect(screen.getByLabelText(/Assister/i)).not.toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Assister/i), { target: { value: 'p2' } });
    fireEvent.click(screen.getByRole('button', { name: /Log Goal/i }));

    expect(onLogGoal).toHaveBeenCalledWith(undefined, 'p2');
  });

  it('preserves an Unknown scorer when editing a goal event', () => {
    const onUpdateGameEvent = jest.fn();
    renderModal({
      onUpdateGameEvent,
      gameEvents: [{ id: 'goal-x', type: 'goal', time: 20, scorerId: undefined }],
    });

    fireEvent.click(screen.getByLabelText(/Event actions/i));
    // Test i18n runs in Finnish; accept either label for the menu/save buttons.
    fireEvent.click(screen.getByText(/^(Edit|Muokkaa)$/i));

    // The edit scorer dropdown surfaces the Unknown sentinel rather than a blank
    expect(screen.getByDisplayValue('Unknown / not sure')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^(Save|Tallenna)$/i }));

    // Saving must keep scorerId undefined — not coerce it to '' or a player
    expect(onUpdateGameEvent).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'goal-x', type: 'goal', scorerId: undefined }),
    );
  });

  /**
   * A goal recorded afterwards has no minute: the list shows none (never
   * "00:00"), the edit has no time field, and saving keeps it untimed.
   * @critical
   */
  it('shows no time for an untimed goal and edits it without one', async () => {
    const onUpdateGameEvent = jest.fn();
    renderModal({
      onUpdateGameEvent,
      gameEvents: [{ id: 'goal-u', type: 'goal', time: 0, timeUnknown: true, scorerId: 'p1' }],
    });
    expect(screen.queryByText('00:00')).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText(/Event actions/i));
    fireEvent.click(screen.getByText(/^(Edit|Muokkaa)$/i));
    expect(screen.queryByPlaceholderText(/MM:SS|MM:SS/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^(Save|Tallenna)$/i }));
    await waitFor(() => {
      expect(onUpdateGameEvent).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'goal-u', time: 0, timeUnknown: true, scorerId: 'p1' }),
      );
    });
  });

  it('reverts the optimistic edit when the persistence write fails', async () => {
    // Storage write fails: the UI must not keep showing the unsaved edit.
    // The failed-write path logs an expected error — silence it for this test.
    const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    mockUpdateGameEvent.mockResolvedValue(false);
    const onUpdateGameEvent = jest.fn();
    renderModal({
      onUpdateGameEvent,
      gameEvents: [{ id: 'goal-1', type: 'goal', time: 15, scorerId: 'p1', assisterId: 'p2' }],
    });

    fireEvent.click(screen.getByLabelText(/Event actions/i));
    fireEvent.click(screen.getByText(/^(Edit|Muokkaa)$/i));

    fireEvent.change(screen.getByDisplayValue('00:15'), { target: { value: '00:30' } });
    fireEvent.click(screen.getByRole('button', { name: /^(Save|Tallenna)$/i }));

    try {
      await waitFor(() => {
        // Optimistic update propagates the edit (time 30), then the failed write
        // rolls back — so the LAST propagated event is the original (time 15).
        expect(onUpdateGameEvent).toHaveBeenLastCalledWith(
          expect.objectContaining({ id: 'goal-1', time: 15 }),
        );
      });
    } finally {
      // Restore even if the assertion throws, so the spy never leaks into other tests.
      consoleSpy.mockRestore();
    }
  });

  it('rejects an out-of-range MM:SS time and does not persist', async () => {
    const onUpdateGameEvent = jest.fn();
    renderModal({
      onUpdateGameEvent,
      gameEvents: [{ id: 'goal-1', type: 'goal', time: 15, scorerId: 'p1' }],
    });

    fireEvent.click(screen.getByLabelText(/Event actions/i));
    fireEvent.click(screen.getByText(/^(Edit|Muokkaa)$/i));

    // 99 seconds is invalid (must be 0-59) — save must be blocked before any write.
    fireEvent.change(screen.getByDisplayValue('00:15'), { target: { value: '00:99' } });
    fireEvent.click(screen.getByRole('button', { name: /^(Save|Tallenna)$/i }));

    expect(mockUpdateGameEvent).not.toHaveBeenCalled();
    expect(onUpdateGameEvent).not.toHaveBeenCalled();
  });

  it('offers to recalculate when the saved score disagrees with the goal log', () => {
    const onRecalculateScore = jest.fn();
    // Goal log has 1 'goal' (our) + 0 opponent → log says 1-0; stored score is 5-0 (drifted).
    renderModal({
      onRecalculateScore,
      gameEvents: [{ id: 'g1', type: 'goal', time: 10, scorerId: 'p1' }],
      homeScore: 5,
      awayScore: 0,
      homeOrAway: 'home',
    });

    fireEvent.click(screen.getByRole('button', { name: /Recalculate score from log/i }));
    // Confirm in the dialog (distinct short label)
    fireEvent.click(screen.getByRole('button', { name: /^Recalculate$/i }));

    expect(onRecalculateScore).toHaveBeenCalled();
  });

  it('names both scores home team first in an away game', () => {
    // Away: stored home 2 - away 0 (ours); the log has one goal of ours -> home 0 - away 1.
    renderModal({
      gameEvents: [{ id: 'g1', type: 'goal', time: 10, scorerId: 'p1' }],
      homeScore: 2,
      awayScore: 0,
      homeOrAway: 'away',
    });
    expect(screen.getByText(/\(2–0\).*\(0–1\)/)).toBeInTheDocument();
  });

  it('does not offer recalculation when the score already matches the log', () => {
    renderModal({
      gameEvents: [{ id: 'g1', type: 'goal', time: 10, scorerId: 'p1' }],
      homeScore: 1,
      awayScore: 0,
      homeOrAway: 'home',
    });

    expect(screen.queryByRole('button', { name: /Recalculate score from log/i })).not.toBeInTheDocument();
  });

  it('does not list Kirjuri note events (they have their own card and must not be goal-editable)', () => {
    renderModal({
      gameEvents: [
        { id: 'goal-1', type: 'goal', time: 15, scorerId: 'p1' },
        { id: 'note-1', type: 'note', time: 20, entityId: 'p2', text: 'hieno syöttö', source: 'dictation' },
      ],
    });
    expect(screen.queryByText(/hieno syöttö/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Unknown Event|Tuntematon/i)).not.toBeInTheDocument();
  });

});
