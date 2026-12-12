import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { GoalEventList } from './GoalEventList';
import type { GameEvent, Player } from '@/types';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (_key: string, def?: string) => def ?? _key }),
}));

const players = [{ id: 'p1', name: 'Emma' }] as unknown as Player[];

const renderList = (goals: GameEvent[], extra: { availablePlayers?: Player[]; nameStyle?: 'full' | 'nickname' } = {}) =>
  render(
    <GoalEventList
      goals={goals}
      availablePlayers={extra.availablePlayers ?? players}
      nameStyle={extra.nameStyle}
      opponentName="FC Rival"
      editingGoalId={null}
      editGoalTime=""
      editGoalScorerId=""
      editGoalAssisterId={undefined}
      goalTimeInputRef={{ current: null }}
      onStartEditGoal={jest.fn()}
      onCancelEditGoal={jest.fn()}
      onSaveEditGoal={jest.fn()}
      onGoalEditKeyDown={jest.fn()}
      onDeleteGoal={jest.fn()}
      onEditGoalTimeChange={jest.fn()}
      onEditGoalScorerChange={jest.fn()}
      onEditGoalAssisterChange={jest.fn()}
    />,
  );

describe('GoalEventList', () => {
  it('names a known scorer', () => {
    renderList([{ id: 'g1', type: 'goal', time: 60, scorerId: 'p1' } as GameEvent]);
    expect(screen.getByText('Emma')).toBeInTheDocument();
  });

  /**
   * A goal whose scorer is not known (or no longer in the game) reads
   * "Unknown" - it used to read "N/A".
   * @edge-case
   */
  it('shows "Unknown", not "N/A", for a goal with no known scorer', () => {
    renderList([{ id: 'g1', type: 'goal', time: 60, scorerId: '' } as GameEvent]);
    expect(screen.getByText('Unknown')).toBeInTheDocument();
    expect(screen.queryByText('N/A')).not.toBeInTheDocument();
  });

  /**
   * Settings -> Player names in statistics, for the scorer and the assister.
   * @critical
   */
  describe('name style', () => {
    const named = [
      { id: 'p1', name: 'Aino Virtanen', nickname: 'Ainu' },
      { id: 'p2', name: 'Eero Mäki' },
    ] as unknown as Player[];
    const goal = { id: 'g1', type: 'goal', time: 60, scorerId: 'p1', assisterId: 'p2' } as GameEvent;

    it('shows full names by default', () => {
      renderList([goal], { availablePlayers: named });
      expect(screen.getByText('Aino Virtanen')).toBeInTheDocument();
      expect(screen.getByText(/Eero Mäki/)).toBeInTheDocument();
    });

    it('shows the nickname, falling back to the full name', () => {
      renderList([goal], { availablePlayers: named, nameStyle: 'nickname' });
      expect(screen.getByText('Ainu')).toBeInTheDocument();
      expect(screen.queryByText('Aino Virtanen')).not.toBeInTheDocument();
      expect(screen.getByText(/Eero Mäki/)).toBeInTheDocument();
    });
  });
});
