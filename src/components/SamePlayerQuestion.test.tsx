/**
 * The guard of the shared player list (owner 2027-01-01): a near-same name asks
 * first, and only "different player" adds anyone.
 */
import React from 'react';
import '@testing-library/jest-dom';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useSamePlayerQuestion } from './SamePlayerQuestion';
import type { Player } from '@/types';

let mockTeams: ReadonlyMap<string, string> | undefined;
jest.mock('@/hooks/usePlayerTeamNames', () => ({ usePlayerTeamNames: () => mockTeams }));

const players = [
  { id: 'k', name: 'Emmi K.' },
  { id: 'l', name: 'Emmi L.' },
  { id: 'a', name: 'Aino' },
] as Player[];

const onAnswer = jest.fn();
const Host: React.FC<{ name: string }> = ({ name }) => {
  const { askSamePlayer, samePlayerDialog } = useSamePlayerQuestion(players);
  return (
    <>
      <button type="button" onClick={() => void askSamePlayer(name).then(onAnswer)}>ask</button>
      {samePlayerDialog}
    </>
  );
};

const ask = async (name: string) => {
  const view = render(<Host name={name} />);
  await act(async () => { fireEvent.click(screen.getByText('ask')); });
  return view;
};
const press = async (name: string) => {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
};

beforeEach(() => {
  onAnswer.mockClear();
  mockTeams = new Map([['k', 'Veto P15']]);
  jest.requireActual('@/hooks/useModalHardwareBack').__resetModalHardwareBackForTests();
});
afterEach(() => cleanup());

describe('useSamePlayerQuestion', () => {
  it('asks nothing about a new name', async () => {
    await ask('Hilla');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onAnswer).toHaveBeenCalledWith('different');
  });

  /** @critical the same child is never added twice */
  it('names the player and their team, and gives that player for "Same player"', async () => {
    await ask('Emmi');
    expect(screen.getByRole('dialog')).toHaveTextContent('You typed Emmi. Already on the list: Emmi K. (Veto P15).');
    await press('Same player');
    await waitFor(() => expect(onAnswer).toHaveBeenCalledWith(players[0]));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('asks about the next candidate after "Different player", then lets the name through', async () => {
    await ask('Emmi');
    await press('Different player');
    expect(screen.getByRole('dialog')).toHaveTextContent('Already on the list: Emmi L.');
    expect(screen.getByRole('dialog')).not.toHaveTextContent('..');
    expect(onAnswer).not.toHaveBeenCalled();
    await press('Different player');
    await waitFor(() => expect(onAnswer).toHaveBeenCalledWith('different'));
  });

  /** @critical Escape and back answer nothing: they must not add a second player */
  it('adds nobody on Escape', async () => {
    await ask('Emmi');
    await act(async () => { fireEvent.keyDown(document, { key: 'Escape' }); });
    await waitFor(() => expect(onAnswer).toHaveBeenCalledWith('dismissed'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('a newer question replaces an unanswered one, which then adds nobody', async () => {
    await ask('Emmi');
    await act(async () => { fireEvent.click(screen.getByText('ask')); });
    expect(onAnswer.mock.calls).toEqual([['dismissed']]);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await press('Same player');
    await waitFor(() => expect(onAnswer).toHaveBeenLastCalledWith(players[0]));
  });

  it('adds nobody when the view closes under the question', async () => {
    const { unmount } = await ask('Emmi');
    await act(async () => { unmount(); });
    await waitFor(() => expect(onAnswer).toHaveBeenCalledWith('dismissed'));
  });
});
