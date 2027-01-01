import React from 'react';
import '@testing-library/jest-dom';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import PlanSubSheet from './PlanSubSheet';
import type { PlanGame, PlanPlayer } from '@/utils/playtimePlanner/types';

const interpolate = (template: string, options?: Record<string, unknown>): string =>
  options
    ? template.replace(/\{\{(\w+)\}\}/g, (_m, k) => (options[k] !== undefined ? String(options[k]) : `{{${k}}}`))
    : template;

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_k: string, dv?: string | Record<string, unknown>, opts?: Record<string, unknown>) =>
      typeof dv === 'string' ? interpolate(dv, opts) : '',
  }),
}));

const players: PlanPlayer[] = [
  { id: 'p1', name: 'Alex' },
  { id: 'p2', name: 'Sam' },
  { id: 'p3', name: 'Jo' },
];

// GK=Alex started; Sam and Jo are the bench candidates.
const makeGame = (subs: PlanGame['subs'] = []): PlanGame => ({
  id: 'g1',
  label: 'Game 1',
  formationId: '5v5-2-2',
  numberOfPeriods: 2,
  periodMinutes: 12,
  included: true,
  startingSlots: [{ slotId: 'gk', playerId: 'p1' }],
  subs,
});

afterEach(() => cleanup());

describe('PlanSubSheet', () => {
  it('names the game in its title only when it is given one', () => {
    const props = { game: makeGame(), slotId: 'gk', players, onAdd: jest.fn(), onClose: jest.fn() };
    const { rerender } = render(<PlanSubSheet {...props} gameLabel="Semi-final" />);
    expect(screen.getByRole('dialog', { name: 'Semi-final, Substitution · GK (Alex)' })).toBeInTheDocument();
    expect(screen.getByTestId('plan-sub-game')).toHaveTextContent('Semi-final');
    rerender(<PlanSubSheet {...props} />);
    expect(screen.getByRole('dialog', { name: 'Substitution · GK (Alex)' })).toBeInTheDocument();
    expect(screen.queryByTestId('plan-sub-game')).not.toBeInTheDocument();
  });

  it('lists subs already planned for the slot; a row opens that change for editing', () => {
    const onEdit = jest.fn();
    const game = makeGame([
      { id: 'x1', slotId: 'gk', inPlayerId: 'p2', timeSeconds: 12 * 60 },
      { id: 'x2', slotId: 's0', inPlayerId: 'p3', timeSeconds: 6 * 60 },
    ]);
    render(
      <PlanSubSheet game={game} slotId="gk" players={players} onAdd={jest.fn()} onEdit={onEdit} onClose={jest.fn()} />,
    );
    // Only THIS slot's planned change is listed (s0's is not).
    expect(screen.queryByText(/6' Jo/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: "Edit sub: 12' Sam" }));
    expect(onEdit).toHaveBeenCalledWith('x1');
  });

  it('names the position + outgoing player and pre-fills the minute to half-time', () => {
    render(
      <PlanSubSheet game={makeGame()} slotId="gk" players={players} onAdd={jest.fn()} onClose={jest.fn()} />,
    );
    expect(screen.getByRole('dialog', { name: 'Substitution · GK (Alex)' })).toBeInTheDocument();
    // 2 × 12 min game -> half-time = 12'.
    expect(screen.getByText("12'")).toBeInTheDocument();
    expect(screen.getByText('half-time')).toBeInTheDocument();
  });

  /** "#1 (Alex)" was read as shirt number 1. @edge-case */
  it('an outfield position is named by its player, never by a number', () => {
    const game: PlanGame = {
      ...makeGame([{ id: 'x1', slotId: 's0', inPlayerId: 'p3', timeSeconds: 6 * 60 }]),
      startingSlots: [{ slotId: 's0', playerId: 'p1' }],
    };
    const props = { game, players, onAdd: jest.fn(), onSave: jest.fn(), onRemove: jest.fn(), onClose: jest.fn() };
    const { rerender } = render(<PlanSubSheet {...props} slotId="s0" />);
    expect(screen.getByRole('dialog', { name: 'Substitution · Alex' })).toBeInTheDocument();
    rerender(<PlanSubSheet {...props} slotId="s1" />);
    expect(screen.getByRole('dialog', { name: 'Substitution' })).toBeInTheDocument();
    cleanup();
    render(<PlanSubSheet {...props} slotId="s0" editSubId="x1" />);
    expect(screen.getByRole('dialog', { name: 'Edit sub · Jo' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/#\d/);
  });

  it('creates the sub with the stepped minute on a single bench tap, then closes', () => {
    const onAdd = jest.fn();
    const onClose = jest.fn();
    render(
      <PlanSubSheet game={makeGame()} slotId="gk" players={players} onAdd={onAdd} onClose={onClose} />,
    );
    // Step 12' -> 10' and pick Sam: two taps total after opening.
    fireEvent.click(screen.getByRole('button', { name: '-1' }));
    fireEvent.click(screen.getByRole('button', { name: '-1' }));
    fireEvent.click(screen.getByRole('button', { name: /Sam/ }));
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd.mock.calls[0][0]).toMatchObject({ slotId: 'gk', inPlayerId: 'p2', timeSeconds: 10 * 60 });
    expect(onClose).toHaveBeenCalled();
  });

  it('clamps the minute strictly below the final whistle', () => {
    // 2×12 min game: max is 23' - a sub AT 24' would grant zero seconds and
    // silently defeat the full-game bench alarm.
    render(
      <PlanSubSheet game={makeGame()} slotId="gk" players={players} onAdd={jest.fn()} onClose={jest.fn()} />,
    );
    const plus = screen.getByRole('button', { name: '+1' });
    for (let i = 0; i < 30; i++) fireEvent.click(plus);
    expect(screen.getByText("23'")).toBeInTheDocument();
  });

  it('offers players already in the game under their own group (rotations legal)', () => {
    const onAdd = jest.fn();
    const game = makeGame([{ id: 'x1', slotId: 'gk', inPlayerId: 'p2', timeSeconds: 720 }]);
    render(
      <PlanSubSheet
        game={game}
        slotId="gk"
        players={players}
        minutesByPlayer={{ p3: { minutes: 6, ratio: 0.3 } }}
        onAdd={onAdd}
        onClose={jest.fn()}
      />,
    );
    // Jo has no appearances -> bench group, carrying his tinted total.
    expect(screen.getByRole('button', { name: /Jo 6'/ })).toBeInTheDocument();
    // Half-time (12') is taken by Sam, so the sheet opens at 17' (5' after him):
    // Sam holds the slot - excluded - while Alex (out at 12') is offered.
    expect(screen.getByText("17'")).toBeInTheDocument();
    expect(screen.getByText('Already in this game')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Sam/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Alex/ })).toBeInTheDocument();

    // Step to 11': now ALEX holds the slot - the exclusion follows the minute.
    fireEvent.click(screen.getByRole('button', { name: '-5' }));
    fireEvent.click(screen.getByRole('button', { name: '-1' }));
    expect(screen.queryByRole('button', { name: /Alex/ })).not.toBeInTheDocument();
    const sam = screen.getByRole('button', { name: /Sam/ });
    fireEvent.click(sam);
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining({ slotId: 'gk', inPlayerId: 'p2' }),
    );
  });

  it('closes on backdrop tap without creating anything', () => {
    const onAdd = jest.fn();
    const onClose = jest.fn();
    render(
      <PlanSubSheet game={makeGame()} slotId="gk" players={players} onAdd={onAdd} onClose={onClose} />,
    );
    fireEvent.click(screen.getByTestId('plan-sub-sheet-backdrop'));
    expect(onClose).toHaveBeenCalled();
    expect(onAdd).not.toHaveBeenCalled();
  });
});

/**
 * One sub per position per minute, and nothing is ever silently replaced.
 * @edge-case
 */
describe('PlanSubSheet: adding at a minute that already has a change', () => {
  it('says which change is there and lets nobody be picked', () => {
    const onAdd = jest.fn();
    const game = makeGame([{ id: 'x1', slotId: 'gk', inPlayerId: 'p2', timeSeconds: 12 * 60 }]);
    render(<PlanSubSheet game={game} slotId="gk" players={players} onAdd={onAdd} onClose={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '-5' }));
    expect(
      screen.getByText("This position already has a sub at 12' (Sam). Pick another minute."),
    ).toBeInTheDocument();
    const jo = screen.getByRole('button', { name: /^Jo/ });
    expect(jo).toBeDisabled();
    fireEvent.click(jo);
    expect(onAdd).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '+1' }));
    expect(screen.queryByText(/already has a sub/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Jo/ })).toBeEnabled();
  });
});

/** @critical */
describe('PlanSubSheet: editing a planned change', () => {
  const chain = [
    { id: 'x1', slotId: 'gk', inPlayerId: 'p2', timeSeconds: 6 * 60 },
    { id: 'x2', slotId: 'gk', inPlayerId: 'p1', timeSeconds: 15 * 60 },
  ];
  const open = (subs: PlanGame['subs'] = chain, over: Partial<PlanGame> = {}) => {
    const fns = { onSave: jest.fn(), onRemove: jest.fn(), onClose: jest.fn(), onAdd: jest.fn() };
    render(
      <PlanSubSheet game={{ ...makeGame(subs), ...over }} slotId="gk" editSubId="x1" players={players} {...fns} />,
    );
    return fns;
  };
  const save = () => screen.getByRole('button', { name: 'Save' });

  it('opens with its own minute and player, and saves both as one step', () => {
    const { onSave, onClose, onAdd } = open();
    expect(screen.getByRole('dialog', { name: 'Edit sub · GK' })).toBeInTheDocument();
    expect(screen.getByText("6'")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sam' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('plan-sub-run')).toHaveTextContent("Start Alex → 6' Sam → 15' Alex");
    fireEvent.click(screen.getByRole('button', { name: '+1' }));
    fireEvent.click(screen.getByRole('button', { name: /^Jo/ }));
    expect(screen.getByTestId('plan-sub-run')).toHaveTextContent("Start Alex → 7' Jo → 15' Alex");
    expect(onSave).not.toHaveBeenCalled(); // a tap only chooses
    fireEvent.click(save());
    expect(onSave).toHaveBeenCalledWith('x1', { minute: 7, playerId: 'p3' });
    expect(onClose).toHaveBeenCalled();
    expect(onAdd).not.toHaveBeenCalled();
  });

  it('an unchanged save only closes; so does the backdrop', () => {
    const { onSave, onClose } = open();
    fireEvent.click(save());
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '+5' }));
    fireEvent.click(screen.getByTestId('plan-sub-sheet-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('a taken minute stops the save and leaves the run as it is', () => {
    const { onSave } = open();
    for (let i = 0; i < 9; i++) fireEvent.click(screen.getByRole('button', { name: '+1' }));
    expect(screen.getByTestId('plan-sub-note-minuteTaken')).toHaveTextContent(
      "This position already has a sub at 15' (Alex). Pick another minute.",
    );
    expect(screen.getByTestId('plan-sub-run')).toHaveTextContent("Start Alex → 6' Sam → 15' Alex");
    expect(save()).toBeDisabled();
    fireEvent.click(save());
    expect(onSave).not.toHaveBeenCalled();
    // One minute on, the return at 15' would do nothing: named, and saving is on.
    fireEvent.click(screen.getByRole('button', { name: '+1' }));
    expect(screen.getByTestId('plan-sub-note-dropped')).toHaveTextContent("15' Alex");
    expect(save()).toBeEnabled();
  });

  it('says the two swap whole games before it is saved', () => {
    open(chain, { startingSlots: [{ slotId: 'gk', playerId: 'p1' }, { slotId: 's0', playerId: 'p3' }] });
    fireEvent.click(screen.getByRole('button', { name: /^Jo/ }));
    expect(screen.getByTestId('plan-sub-note-swap')).toHaveTextContent(
      'Jo is already on the field then. If you save, Jo and Sam swap places for the whole game.',
    );
    expect(save()).toBeEnabled();
  });

  it('a change past the final whistle opens with the reason and steps into the game', () => {
    const { onSave } = open([{ id: 'x1', slotId: 'gk', inPlayerId: 'p2', timeSeconds: 30 * 60 }]);
    expect(screen.getByTestId('plan-sub-note-afterEnd')).toHaveTextContent("The game ends at 24'. Pick an earlier minute.");
    expect(save()).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '-1' }));
    fireEvent.click(save());
    expect(onSave).toHaveBeenCalledWith('x1', { minute: 23, playerId: 'p2' });
  });

  it('removes from the sheet without asking', () => {
    const { onRemove, onClose } = open();
    fireEvent.click(screen.getByRole('button', { name: 'Remove sub' }));
    expect(onRemove).toHaveBeenCalledWith('x1');
    expect(onClose).toHaveBeenCalled();
  });
});
