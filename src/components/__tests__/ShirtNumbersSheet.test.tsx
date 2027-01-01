/**
 * All shirt numbers of a match on one list (finding C21). The host here does what the match
 * does: its players follow the shared player list through the same merge.
 */
import React, { useState } from 'react';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { useQuery } from '@tanstack/react-query';
import { render } from '../../../tests/utils/test-utils';
import { AndroidBackHistory } from '../../../tests/utils/androidBackHistory';
import ShirtNumbersSheet from '../ShirtNumbersSheet';
import { queryKeys } from '@/config/queryKeys';
import { __resetModalHardwareBackForTests, useHardwareBackSubLevel } from '@/hooks/useModalHardwareBack';
import { mergeClubRosterIntoGamePlayers } from '@/utils/gamePlayerList';
import { getMasterRoster, updatePlayer } from '@/utils/masterRosterManager';
import type { Player } from '@/types';

jest.mock('@/utils/masterRosterManager', () => ({ getMasterRoster: jest.fn(), updatePlayer: jest.fn() }));
const mockStore = { userId: 'u1', getStore: jest.fn(), isUserScoped: true };
jest.mock('@/hooks/useDataStore', () => ({ useDataStore: () => mockStore }));
const mockToast = { showToast: jest.fn(), dismissToast: jest.fn() };
jest.mock('@/contexts/ToastProvider', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => children,
  useToast: () => mockToast,
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'en' },
    t: (_key: string, text: string, values?: Record<string, string>) =>
      text.replace(/\{\{(\w+)\}\}/g, (_m, name: string) => values?.[name] ?? ''),
  }),
}));

const mockUpdate = updatePlayer as jest.Mock;
const mockRoster = getMasterRoster as jest.Mock;

const player = (id: string, name: string, jerseyNumber?: string): Player => ({ id, name, jerseyNumber });
/** The shared list. The match also has "gone", who was deleted from it. */
let roster: Player[];
const gone = player('gone', 'Test Player Gone');
const onSetMatchNumbers = jest.fn();
const onHostBack = jest.fn();

function Match() {
  const [copies, setCopies] = useState<Player[]>([...roster, gone]);
  const [open, setOpen] = useState(false);
  const { data } = useQuery({ queryKey: [...queryKeys.masterRoster, 'u1'], queryFn: () => getMasterRoster('u1') });
  const players = data ? mergeClubRosterIntoGamePlayers(copies, data) : copies;
  useHardwareBackSubLevel(true, onHostBack);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Add numbers</button>
      <output data-testid="match-numbers">{players.map((p) => `${p.id}:${p.jerseyNumber ?? ''}`).join(' ')}</output>
      {open && (
        <ShirtNumbersSheet
          players={players.filter((p) => p.id !== 'other')}
          onSetMatchNumbers={(numbers) => {
            onSetMatchNumbers(numbers);
            setCopies((current) => current.map((p) => (p.id in numbers ? { ...p, jerseyNumber: numbers[p.id] } : p)));
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

let h: AndroidBackHistory;
beforeEach(() => {
  jest.clearAllMocks();
  roster = [
    player('a', 'Test Player Aa'),
    { ...player('b', 'Test Player Bb', '7'), isGoalie: true },
    player('c', 'Test Player Cc'),
    player('other', 'Test Player Other', '9'),
  ];
  mockRoster.mockImplementation(async () => roster);
  mockUpdate.mockImplementation(async (id: string, updates: Partial<Player>) => {
    if (!roster.some((p) => p.id === id)) return null;
    roster = roster.map((p) => (p.id === id ? { ...p, ...updates } : p));
    return roster.find((p) => p.id === id) ?? null;
  });
  __resetModalHardwareBackForTests();
  h = new AndroidBackHistory().install();
});
afterEach(() => {
  cleanup();
  h.uninstall();
  __resetModalHardwareBackForTests();
});

const sheet = () => screen.queryByRole('dialog', { name: 'Shirt numbers' });
const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
const type = (name: string, value: string) => fireEvent.change(field(name), { target: { value } });
const openSheet = async () => {
  render(<Match />);
  await h.tap(await screen.findByRole('button', { name: 'Add numbers' }));
  await screen.findByRole('dialog', { name: 'Shirt numbers' });
  await screen.findByText('removed from player list');
};
const save = async () => {
  await act(async () => {
    fireEvent.click(screen.getByTestId('shirt-numbers-save'));
  });
};

describe('ShirtNumbersSheet', () => {
  it('lists every player of the match with the current number, on a number keyboard', async () => {
    await openSheet();
    expect(screen.getAllByRole('textbox').map((f) => (f as HTMLInputElement).value)).toEqual(['', '7', '', '']);
    expect(field('Test Player Bb')).toHaveAttribute('inputmode', 'numeric');
    type('Test Player Aa', '1a2345');
    expect(field('Test Player Aa')).toHaveValue('123');
  });

  /** @critical */
  it('saves only the changed players, by id, and the match follows at once', async () => {
    await openSheet();
    type('Test Player Aa', '10');
    type('Test Player Bb', '8');
    type('Test Player Cc', '5');
    type('Test Player Cc', ''); // back to what it was
    await save();
    await waitFor(() => expect(sheet()).not.toBeInTheDocument());
    expect(mockUpdate.mock.calls).toEqual([
      ['a', { jerseyNumber: '10' }, 'u1'],
      ['b', { jerseyNumber: '8' }, 'u1'],
    ]);
    expect(onSetMatchNumbers).not.toHaveBeenCalled();
    expect(screen.getByTestId('match-numbers')).toHaveTextContent('a:10 b:8 c: other:9 gone:');
  });

  it('a number can be taken away', async () => {
    await openSheet();
    type('Test Player Bb', '');
    await save();
    await waitFor(() => expect(sheet()).not.toBeInTheDocument());
    expect(mockUpdate.mock.calls).toEqual([['b', { jerseyNumber: '' }, 'u1']]);
  });

  /** @edge-case */
  it('a player deleted from the player list gets the number in this match only', async () => {
    await openSheet();
    type('Test Player Gone', '4');
    await save();
    await waitFor(() => expect(sheet()).not.toBeInTheDocument());
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(onSetMatchNumbers).toHaveBeenCalledWith({ gone: '4' });
    expect(screen.getByTestId('match-numbers')).toHaveTextContent('gone:4');
  });

  it('Cancel saves nothing', async () => {
    await openSheet();
    type('Test Player Aa', '10');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(sheet()).not.toBeInTheDocument();
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(onSetMatchNumbers).not.toHaveBeenCalled();
  });

  it('a tap outside closes it only while nothing is typed', async () => {
    await openSheet();
    type('Test Player Aa', '10');
    fireEvent.click(sheet()!.parentElement!);
    expect(sheet()).toBeInTheDocument();
    type('Test Player Aa', '');
    fireEvent.click(sheet()!.parentElement!);
    expect(sheet()).not.toBeInTheDocument();
  });

  /** @critical */
  it('a failed save stays open with the typed numbers', async () => {
    mockUpdate.mockResolvedValue(null);
    await openSheet();
    type('Test Player Aa', '10');
    await save();
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save. Please try again.');
    expect(field('Test Player Aa')).toHaveValue('10');
    expect(screen.getByTestId('shirt-numbers-save')).toBeEnabled();
    expect(screen.getByTestId('match-numbers')).toHaveTextContent('a: b:7');
  });

  /** @critical */
  it('a partly failed save names who is missing, and the next try saves only them', async () => {
    const works = mockUpdate.getMockImplementation()!;
    mockUpdate.mockImplementation(async (id: string, updates: Partial<Player>) => (id === 'c' ? null : works(id, updates)));
    await openSheet();
    type('Test Player Aa', '10');
    type('Test Player Cc', '5');
    await save();
    expect(await screen.findByRole('alert')).toHaveTextContent('Some numbers were not saved: Test Player Cc. Try again.');
    expect(screen.getByTestId('match-numbers')).toHaveTextContent('a:10 b:7 c: other:9');
    expect(field('Test Player Cc')).toHaveValue('5');

    mockUpdate.mockClear();
    mockUpdate.mockImplementation(works);
    await save();
    await waitFor(() => expect(sheet()).not.toBeInTheDocument());
    expect(mockUpdate.mock.calls).toEqual([['c', { jerseyNumber: '5' }, 'u1']]);
    expect(screen.getByTestId('match-numbers')).toHaveTextContent('a:10 b:7 c:5');
  });

  it('the same number on two players is a note on both rows and does not stop the save', async () => {
    await openSheet();
    expect(screen.queryByText(/Same number/)).not.toBeInTheDocument();
    type('Test Player Aa', '7');
    const row = (name: string) => within(field(name).closest('li')!);
    expect(row('Test Player Aa').getByText('Same number: Test Player Bb')).toBeInTheDocument();
    expect(row('Test Player Bb').getByText('Same number: Test Player Aa')).toBeInTheDocument();
    await save();
    await waitFor(() => expect(sheet()).not.toBeInTheDocument());
    expect(mockUpdate.mock.calls).toEqual([['a', { jerseyNumber: '7' }, 'u1']]);
  });

  /** @critical */
  it("the phone's back closes only the sheet and saves nothing", async () => {
    await openSheet();
    type('Test Player Aa', '10');
    await h.userBack();
    expect(sheet()).not.toBeInTheDocument();
    expect(onHostBack).not.toHaveBeenCalled();
    expect(h.exited).toBe(false);
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  /** @edge-case */
  it('while saving the buttons wait, and a failure after the phone\'s back is still told', async () => {
    let finish: (value: Player | null) => void = () => {};
    mockUpdate.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    await openSheet();
    type('Test Player Aa', '10');
    await save();
    expect(screen.getByTestId('shirt-numbers-save')).toBeDisabled();
    fireEvent.click(screen.getByTestId('shirt-numbers-save'));
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    await h.userBack();
    expect(sheet()).not.toBeInTheDocument();
    await act(async () => finish(null));
    await waitFor(() => expect(mockToast.showToast).toHaveBeenCalledWith('Could not save. Please try again.', 'error'));
  });
});
