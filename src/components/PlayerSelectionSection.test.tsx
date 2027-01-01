/**
 * Roster bridge (3.2) - the inline add-form's serialization gate. The whole
 * section serializes against the modal's in-flight mutations via `disabled`
 * (= GameSettingsModal's isProcessing); the OPEN add-form must respect it
 * too, not just the trigger button (review regression test).
 */
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import PlayerSelectionSection from './PlayerSelectionSection';
import type { Player } from '@/types';

const players: Player[] = [{ id: 'p1', name: 'Pelaaja 1', isGoalie: false } as Player];

const baseProps = {
  availablePlayers: players,
  selectedPlayerIds: [] as string[],
  onSelectedPlayersChange: jest.fn(),
  title: 'Select Players',
  playersSelectedText: 'selected',
  selectAllText: 'Select All',
  noPlayersText: 'No players',
  addPlayerLabel: 'Add to club roster',
  addPlayerPlaceholder: 'New player name',
};

describe('PlayerSelectionSection - inline add-form disabled gate (3.2)', () => {
  it('the OPEN form is fully non-interactive while disabled (isProcessing)', () => {
    const onAddPlayer = jest.fn().mockResolvedValue(true);
    const { rerender } = render(
      <PlayerSelectionSection {...baseProps} onAddPlayer={onAddPlayer} disabled={false} />,
    );
    fireEvent.click(screen.getByRole('button', { name: '+ Add to club roster' }));
    fireEvent.change(screen.getByPlaceholderText('New player name'), { target: { value: 'Uusi' } });

    // The modal enters a mutation (isProcessing -> disabled): every control
    // of the open form locks, and submit is a no-op.
    rerender(<PlayerSelectionSection {...baseProps} onAddPlayer={onAddPlayer} disabled={true} />);
    expect(screen.getByPlaceholderText('New player name')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Add to club roster' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Add to club roster - cancel' })).toBeDisabled();
    fireEvent.submit(screen.getByPlaceholderText('New player name').closest('form')!);
    expect(onAddPlayer).not.toHaveBeenCalled();
  });
});

describe('PlayerSelectionSection - archived players', () => {
  it('marks an archived player that is listed (already in this game, team or plan)', () => {
    render(
      <PlayerSelectionSection
        {...baseProps}
        availablePlayers={[...players, { id: 'p2', name: 'Lähtenyt', archived: true } as Player]}
      />,
    );
    expect(screen.getByText('Lähtenyt')).toBeInTheDocument();
    expect(screen.getAllByText('archived')).toHaveLength(1);
  });
});

describe('PlayerSelectionSection - order and removed players', () => {
  it('lists players by last name, like the club roster', () => {
    render(
      <PlayerSelectionSection
        {...baseProps}
        availablePlayers={[{ id: 'a', name: 'Väinö Virtanen' }, { id: 'b', name: 'Eetu Aho' }] as Player[]}
      />,
    );
    const names = screen.getAllByRole('checkbox').slice(1).map((c) => c.closest('label')?.textContent?.trim());
    expect(names).toEqual(['Eetu Aho', 'Väinö Virtanen']);
  });

  it('marks a player removed from the club roster', () => {
    render(
      <PlayerSelectionSection
        {...baseProps}
        availablePlayers={[{ id: 's1', name: 'Sanni Lahti' }, { id: 's2', name: 'Sanni Lahti' }] as Player[]}
        removedPlayerIds={new Set(['s2'])}
      />,
    );
    expect(screen.getAllByText('removed from player list')).toHaveLength(1);
  });
});

/** Review 7.L4: Select All compared counts only, and selected in storage order. */
describe('PlayerSelectionSection - Select All', () => {
  const squad = [
    { id: 'a', name: 'Aino Virta', isGoalie: false },
    { id: 'b', name: 'Bea Aalto', isGoalie: false },
  ] as Player[];

  it('is ticked only when every listed player is selected, whatever the count', () => {
    render(<PlayerSelectionSection {...baseProps} availablePlayers={squad} selectedPlayerIds={['a', 'gone']} />);
    expect(screen.getByRole('checkbox', { name: 'Select All' })).not.toBeChecked();
  });

  it('selects everyone in the order shown (last name)', () => {
    const onSelectedPlayersChange = jest.fn();
    render(<PlayerSelectionSection {...baseProps} availablePlayers={squad} onSelectedPlayersChange={onSelectedPlayersChange} />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select All' }));
    expect(onSelectedPlayersChange).toHaveBeenCalledWith(['b', 'a']); // Aalto before Virta
  });
});

/** Review 7.L9: a search box once the picker list is long. */
describe('PlayerSelectionSection - search', () => {
  const many = Array.from({ length: 14 }, (_, i) => ({ id: `p${i}`, name: `Player ${String.fromCharCode(65 + i)}`, jerseyNumber: String(i + 1), isGoalie: false })) as Player[];

  it('has no search box for a short list', () => {
    render(<PlayerSelectionSection {...baseProps} />);
    expect(screen.queryByTestId('player-picker-search')).not.toBeInTheDocument();
  });

  it('narrows a long list by name or shirt number; ticks still work', () => {
    const onSelectedPlayersChange = jest.fn();
    render(<PlayerSelectionSection {...baseProps} availablePlayers={many} onSelectedPlayersChange={onSelectedPlayersChange} />);
    fireEvent.change(screen.getByTestId('player-picker-search'), { target: { value: '12' } });
    expect(screen.getByText('Player L')).toBeInTheDocument();
    expect(screen.queryByText('Player A')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: /Player L/ }));
    expect(onSelectedPlayersChange).toHaveBeenCalledWith(['p11']);
    fireEvent.change(screen.getByTestId('player-picker-search'), { target: { value: 'zzz' } });
    expect(screen.getByTestId('player-picker-no-results')).toBeInTheDocument();
  });
});

describe('PlayerSelectionSection - several names typed at once', () => {
  it('adds each name; the ones refused stay in the field with the reason', async () => {
    const onAddPlayer = jest.fn(async (name: string) => (name === 'Eeli' ? 'Eeli is taken' : true as const));
    render(<PlayerSelectionSection {...baseProps} onAddPlayer={onAddPlayer} />);
    fireEvent.click(screen.getByRole('button', { name: '+ Add to club roster' }));
    fireEvent.change(screen.getByPlaceholderText('New player name'), { target: { value: 'Aino, Eeli, Hilla' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add to club roster' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Eeli is taken');
    expect(onAddPlayer.mock.calls.map(([name]) => name)).toEqual(['Aino', 'Eeli', 'Hilla']);
    expect(screen.getByPlaceholderText('New player name')).toHaveValue('Eeli');
  });

  it('names with a comma in them stay whole in the field for the next try', async () => {
    const onAddPlayer = jest.fn(async (name: string) => (name === 'Hilla' ? (true as const) : 'Not saved'));
    render(<PlayerSelectionSection {...baseProps} onAddPlayer={onAddPlayer} />);
    fireEvent.click(screen.getByRole('button', { name: '+ Add to club roster' }));
    const field = screen.getByPlaceholderText('New player name');
    fireEvent.change(field, { target: { value: 'Virtanen, Aino; Hilla; Quist, Sami' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add to club roster' }));
    await waitFor(() => expect(field).toHaveValue('Virtanen, Aino; Quist, Sami'));
    onAddPlayer.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Add to club roster' }));
    await waitFor(() => expect(onAddPlayer.mock.calls.map(([name]) => name)).toEqual(['Virtanen, Aino', 'Quist, Sami']));
  });

  it('the separator around one name is not saved into it, with a nickname either', async () => {
    const onAddPlayer = jest.fn(async () => true as const);
    render(<PlayerSelectionSection {...baseProps} addPlayerNicknamePlaceholder="Nickname" onAddPlayer={onAddPlayer} />);
    fireEvent.click(screen.getByRole('button', { name: '+ Add to club roster' }));
    fireEvent.change(screen.getByPlaceholderText('New player name'), { target: { value: 'Nguyen, Linh;' } });
    fireEvent.change(screen.getByPlaceholderText('Nickname'), { target: { value: 'Linh' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add to club roster' }));
    await waitFor(() => expect(onAddPlayer).toHaveBeenCalledWith('Nguyen, Linh', 'Linh'));
  });
});
