import React from 'react';
import '@testing-library/jest-dom';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import PlanFieldView from './PlanFieldView';
import type { PlanGame, PlanPlayer } from '@/utils/playtimePlanner/types';

const interpolate = (template: string, options?: Record<string, unknown>): string =>
  options
    ? template.replace(/\{\{(\w+)\}\}/g, (_m, k) => (options[k] !== undefined ? String(options[k]) : `{{${k}}}`))
    : template;

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_k: string, dv?: string | Record<string, unknown>, opts?: Record<string, unknown>) => {
      if (typeof dv === 'string') return interpolate(dv, opts);
      // Options-object form incl. i18next plurals: t(key, { count, defaultValue_one, defaultValue_other }).
      const o = (dv ?? {}) as Record<string, unknown>;
      const template =
        o.count === 1 && typeof o.defaultValue_one === 'string'
          ? o.defaultValue_one
          : typeof o.defaultValue_other === 'string'
            ? o.defaultValue_other
            : '';
      return interpolate(template, o);
    },
  }),
}));

// The chain sheet's phone-back registration is covered in its own suites.
jest.mock('@/hooks/useModalHardwareBack', () => ({
  useHardwareBackSubLevel: jest.fn(),
}));

const players: PlanPlayer[] = [
  { id: 'p1', name: 'Alex' },
  { id: 'p2', name: 'Sam' },
  { id: 'p3', name: 'Jo' },
  { id: 'p4', name: 'Max' },
  { id: 'p5', name: 'Kai' },
];

const makeGame = (startingSlots: PlanGame['startingSlots'] = []): PlanGame => ({
  id: 'g1',
  label: 'Game 1',
  formationId: '5v5-2-2', // GK + 4 field = 5 slots
  numberOfPeriods: 2,
  periodMinutes: 12,
  included: true,
  startingSlots,
  subs: [],
});

afterEach(() => cleanup());

describe('PlanFieldView', () => {
  /** @edge-case the actions never float over the pitch where the screen has a bottom row for them */
  it('draws the selection actions in the host it is given, and only sticks without one', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const onActive = jest.fn();
    const props = { game: makeGame(), players, onAssign: jest.fn(), onSelectionActiveChange: onActive };
    const { rerender, unmount } = render(<PlanFieldView {...props} actionsHost={host} />);
    // Nothing selected: Auto-fill stays under the pitch, not in the row.
    expect(host).toBeEmptyDOMElement();
    expect(screen.getByTestId('plan-field-actions')).not.toHaveClass('sticky');
    fireEvent.click(screen.getByLabelText('GK: empty'));
    expect(onActive).toHaveBeenLastCalledWith(true);
    expect(host).toContainElement(screen.getByTestId('plan-field-actions'));
    // Another pitch has the row now: this selection ends.
    rerender(<PlanFieldView {...props} actionsHost={null} />);
    expect(onActive).toHaveBeenLastCalledWith(false);
    expect(screen.queryByRole('button', { name: 'Sub…' })).not.toBeInTheDocument();
    expect(host).toBeEmptyDOMElement();
    expect(screen.getByTestId('plan-field-actions')).not.toHaveClass('sticky');
    // A screen without a bottom row.
    rerender(<PlanFieldView {...props} />);
    expect(screen.getByTestId('plan-field-actions')).toHaveClass('sticky');
    unmount();
    expect(onActive).toHaveBeenLastCalledWith(false);
    host.remove();
  });

  it('assigns a bench player to a tapped empty slot', () => {
    const onAssign = jest.fn();
    render(<PlanFieldView game={makeGame()} players={players} onAssign={onAssign} />);

    // Tap the goalkeeper slot (unique aria-label), then a bench player.
    fireEvent.click(screen.getByLabelText('GK: empty'));
    fireEvent.click(screen.getByRole('button', { name: /^Alex/ }));

    expect(onAssign).toHaveBeenCalledWith('gk', 'p1');
  });

  it('quick-places a bench player into the first empty outfield slot (not the GK)', () => {
    const onAssign = jest.fn();
    render(<PlanFieldView game={makeGame()} players={players} onAssign={onAssign} />);

    // No slot selected: tapping a bench player drops them into the first empty
    // slot, skipping the goalkeeper so nobody is silently made the keeper.
    fireEvent.click(screen.getByRole('button', { name: /^Sam/ }));
    expect(onAssign).toHaveBeenCalledTimes(1);
    expect(onAssign).toHaveBeenCalledWith('s0', 'p2');
  });

  it('auto-fills every empty slot from the bench', () => {
    const onAssign = jest.fn();
    render(<PlanFieldView game={makeGame()} players={players} onAssign={onAssign} />);

    fireEvent.click(screen.getByRole('button', { name: 'Auto-fill' }));
    // 5 slots (GK + 4 field), 5 bench players → all slots filled, distinct players.
    expect(onAssign).toHaveBeenCalledTimes(5);
    const assignedPlayers = onAssign.mock.calls.map((c) => c[1]);
    expect(new Set(assignedPlayers).size).toBe(5);
  });

  it('renders a slot with a planned sub as a divided pill: both names + minute visible', () => {
    const game: PlanGame = {
      ...makeGame([{ slotId: 'gk', playerId: 'p1' }]),
      subs: [{ id: 's1', slotId: 'gk', timeSeconds: 6 * 60, inPlayerId: 'p2' }],
    };
    render(<PlanFieldView game={game} players={players} onAssign={jest.fn()} />);
    // Starter and incoming player are BOTH permanently on the field (no tooltip),
    // with the sub minute as a tag on the incoming segment.
    const slot = screen.getByLabelText("GK: Alex; 6' Sam");
    expect(slot).toHaveTextContent('Alex');
    expect(slot).toHaveTextContent("6'");
    expect(slot).toHaveTextContent('Sam');
  });

  it('keeps a scheduled sub visible as a pill even after the starter is cleared', () => {
    // The engine still grants the incoming player minutes from 12' on, so the
    // field must not pretend the slot is plain empty (regression guard).
    const game: PlanGame = {
      ...makeGame([]), // no starter in the GK slot
      subs: [{ id: 's1', slotId: 'gk', timeSeconds: 6 * 60, inPlayerId: 'p2' }],
    };
    render(<PlanFieldView game={game} players={players} onAssign={jest.fn()} />);
    const slot = screen.getByLabelText(/GK: empty; 6' Sam/);
    expect(slot).toHaveTextContent("6'");
    expect(slot).toHaveTextContent('Sam');
  });

  it('folds the incoming players into the slot aria-label (SRs never see pill contents)', () => {
    const game: PlanGame = {
      ...makeGame([{ slotId: 'gk', playerId: 'p1' }]),
      subs: [{ id: 's1', slotId: 'gk', timeSeconds: 6 * 60, inPlayerId: 'p2' }],
    };
    render(<PlanFieldView game={game} players={players} onAssign={jest.fn()} />);
    expect(screen.getByLabelText("GK: Alex; 6' Sam")).toBeInTheDocument();
  });

  it('a sub at the final whistle grants nothing and must NOT silence the bench alarm', () => {
    // 2×12 min game: a "sub" at 24' is zero seconds of playtime.
    const game: PlanGame = {
      ...makeGame([{ slotId: 'gk', playerId: 'p1' }]),
      subs: [{ id: 's1', slotId: 'gk', timeSeconds: 24 * 60, inPlayerId: 'p2' }],
    };
    render(<PlanFieldView game={game} players={players} onAssign={jest.fn()} />);
    // Sam's bench chip still carries the "Not in this game" alarm.
    expect(screen.getByRole('button', { name: /Sam.*Not in this game/ })).toBeInTheDocument();
  });

  it('highlight mode rings the tracked player and dims the rest', () => {
    render(
      <PlanFieldView
        game={makeGame([{ slotId: 'gk', playerId: 'p1' }])}
        players={players}
        onAssign={jest.fn()}
        highlightPlayerIds={["p2"]}
      />,
    );
    // Sam (bench) is tracked: their DISC (inner span) is ringed, not dimmed.
    const sam = screen.getByRole('button', { name: /^Sam/ });
    expect(sam.querySelector('span')?.className).toContain('ring-action');
    // Dimming lives on the positioning wrapper (the disc button's parent).
    const alexSlot = screen.getByLabelText('GK: Alex');
    expect(alexSlot.parentElement?.className).toContain('opacity-40');
  });

  it('clears an occupied slot completely via onClearSlot (no partial fallback)', () => {
    const onAssign = jest.fn();
    const onClearSlot = jest.fn();
    render(
      <PlanFieldView
        game={makeGame([{ slotId: 'gk', playerId: 'p1' }])}
        players={players}
        onAssign={onAssign}
        onClearSlot={onClearSlot}
      />,
    );

    // GK slot now shows the player in its label.
    fireEvent.click(screen.getByLabelText('GK: Alex'));
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));

    expect(onClearSlot).toHaveBeenCalledWith('gk');
    // Without onClearSlot wired the button doesn't render at all - "Clear"
    // can never silently mean starter-only.
    expect(onAssign).not.toHaveBeenCalledWith('gk', null);
  });

  it('shows cumulative plan minutes on bench chips and filled discs when provided', () => {
    render(
      <PlanFieldView
        game={makeGame([{ slotId: 'gk', playerId: 'p1' }])}
        players={players}
        onAssign={jest.fn()}
        minutesByPlayer={{
          p1: { minutes: 42, ratio: 1.0 },
          p2: { minutes: 6, ratio: 0.2 },
        }}
      />,
    );
    // Bench chip: name + tinted minutes (number AND colour, never colour alone).
    expect(screen.getByRole('button', { name: /Sam 6'/ })).toBeInTheDocument();
    // Filled disc: minutes under the disc.
    expect(screen.getByText("42'")).toBeInTheDocument();
  });

  it('excludes assigned players from the bench', () => {
    render(
      <PlanFieldView
        game={makeGame([{ slotId: 'gk', playerId: 'p1' }])}
        players={players}
        onAssign={jest.fn()}
      />,
    );
    // Bench buttons list the unassigned players, not the placed one. Alex sits on
    // the GK disc (accessible name "GK: Alex"), so there is no bench button "Alex".
    expect(screen.queryByRole('button', { name: /^Alex/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Sam/ })).toBeInTheDocument();
  });
});

describe('PlanFieldView direct manipulation (tap-tap swap / move / clear)', () => {
  it('tap one filled disc, tap another: the two players swap whole-game', () => {
    const onSwapPlayers = jest.fn();
    render(
      <PlanFieldView
        game={makeGame([
          { slotId: 'gk', playerId: 'p1' },
          { slotId: 's0', playerId: 'p2' },
        ])}
        players={players}
        onAssign={jest.fn()}
        onSwapPlayers={onSwapPlayers}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'GK: Alex' }));
    fireEvent.click(screen.getByRole('button', { name: '#1: Sam' }));
    expect(onSwapPlayers).toHaveBeenCalledWith('p1', 'p2');
  });

  /** @critical */
  it('a changed reset key ends the selection: the next tap selects instead of swapping', () => {
    const onSwapPlayers = jest.fn();
    const game = makeGame([
      { slotId: 's0', playerId: 'p1' },
      { slotId: 's1', playerId: 'p2' },
    ]);
    const props = { game, players, onAssign: jest.fn(), onSwapPlayers };
    const { rerender } = render(<PlanFieldView {...props} selectionResetKey="open" />);
    fireEvent.click(screen.getByRole('button', { name: '#1: Alex' }));
    rerender(<PlanFieldView {...props} selectionResetKey="open" />);
    expect(screen.getByRole('button', { name: '#1: Alex' })).toHaveAttribute('aria-pressed', 'true');
    rerender(<PlanFieldView {...props} selectionResetKey="closed" />);
    fireEvent.click(screen.getByRole('button', { name: '#2: Sam' }));
    expect(onSwapPlayers).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '#2: Sam' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('tap a pill STINT, tap a disc with no stint handler wired: falls back to the whole-game swap', () => {
    const onSwapPlayers = jest.fn();
    const game = {
      ...makeGame([
        { slotId: 'gk', playerId: 'p1' },
        { slotId: 's0', playerId: 'p3' },
      ]),
      subs: [{ id: 'x1', slotId: 'gk', timeSeconds: 720, inPlayerId: 'p2' }],
    };
    render(
      <PlanFieldView game={game} players={players} onAssign={jest.fn()} onSwapPlayers={onSwapPlayers} />,
    );
    // The 12' Sam segment is its own tap target inside the GK pill.
    fireEvent.click(screen.getByRole('button', { name: "12' Sam (GK)" }));
    fireEvent.click(screen.getByRole('button', { name: '#1: Jo' }));
    expect(onSwapPlayers).toHaveBeenCalledWith('p2', 'p3');
  });

  it('tap a filled disc, tap an empty spot: the player moves there', () => {
    const onAssign = jest.fn();
    render(
      <PlanFieldView
        game={makeGame([{ slotId: 's0', playerId: 'p1' }])}
        players={players}
        onAssign={onAssign}
        onSwapPlayers={jest.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '#1: Alex' }));
    fireEvent.click(screen.getByRole('button', { name: 'GK: empty' }));
    expect(onAssign).toHaveBeenCalledWith('gk', 'p1');
  });

  it('tap a pill stint, tap an empty spot: the STINT moves to that position', () => {
    const onMoveSub = jest.fn();
    const game = {
      ...makeGame([{ slotId: 'gk', playerId: 'p1' }]),
      subs: [{ id: 'x1', slotId: 'gk', timeSeconds: 720, inPlayerId: 'p2' }],
    };
    render(
      <PlanFieldView game={game} players={players} onAssign={jest.fn()} onMoveSub={onMoveSub} />,
    );
    fireEvent.click(screen.getByRole('button', { name: "12' Sam (GK)" }));
    fireEvent.click(screen.getByRole('button', { name: '#1: empty' }));
    expect(onMoveSub).toHaveBeenCalledWith('x1', 's0');
  });

  it('tap a stint, tap its own empty kickoff spot: the incomer is PROMOTED to starter', () => {
    const onPromoteSub = jest.fn();
    const onMoveSub = jest.fn();
    const game = {
      ...makeGame([]), // GK slot starterless
      subs: [{ id: 'x1', slotId: 'gk', timeSeconds: 720, inPlayerId: 'p2' }],
    };
    render(
      <PlanFieldView
        game={game}
        players={players}
        onAssign={jest.fn()}
        onMoveSub={onMoveSub}
        onPromoteSub={onPromoteSub}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: "12' Sam (GK)" }));
    fireEvent.click(screen.getByRole('button', { name: 'GK: empty' }));
    expect(onPromoteSub).toHaveBeenCalledWith('x1', 'gk', 'p2');
    expect(onMoveSub).not.toHaveBeenCalled();
  });

  it('tap a pill stint, tap a bench disc: that player takes over the stint', () => {
    const onSetSubPlayer = jest.fn();
    const game = {
      ...makeGame([{ slotId: 'gk', playerId: 'p1' }]),
      subs: [{ id: 'x1', slotId: 'gk', timeSeconds: 720, inPlayerId: 'p2' }],
    };
    render(
      <PlanFieldView game={game} players={players} onAssign={jest.fn()} onSetSubPlayer={onSetSubPlayer} />,
    );
    fireEvent.click(screen.getByRole('button', { name: "12' Sam (GK)" }));
    fireEvent.click(screen.getByRole('button', { name: /^Jo/ }));
    expect(onSetSubPlayer).toHaveBeenCalledWith('x1', 'p3');
  });

  describe('a selected stint can go to ANY player (owner report: not just the bench)', () => {
    // Alex starts in goal, Sam comes on for him at 12'; Jo starts #1.
    const stintGame = () => ({
      ...makeGame([
        { slotId: 'gk', playerId: 'p1' },
        { slotId: 's0', playerId: 'p3' },
      ]),
      subs: [{ id: 'x1', slotId: 'gk', timeSeconds: 720, inPlayerId: 'p2' }],
    });

    it('lists players already in this game under their own label, after the bench', () => {
      render(
        <PlanFieldView game={stintGame()} players={players} onAssign={jest.fn()} onSetSubPlayer={jest.fn()} />,
      );
      // Without a stint selected the strip is the plain bench (no starters).
      expect(screen.queryByText('Already in this game')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: "12' Sam (GK)" }));
      expect(screen.getByText('Already in this game')).toBeInTheDocument();
      const inGame = screen.getByTestId('plan-stint-in-game');
      // Jo (starter elsewhere) is offered; Alex (who goes off for this change)
      // and Sam (the stint's own player) are not - both would be no-ops.
      expect(inGame).toHaveTextContent('Jo');
      expect(inGame).not.toHaveTextContent('Alex');
      expect(inGame).not.toHaveTextContent('Sam');
      // True bench players still come first, outside the in-game group.
      expect(screen.getByRole('button', { name: /^Max/ })).toBeInTheDocument();
      expect(inGame).not.toHaveTextContent('Max');
    });

    it('excludes absentees from both groups', () => {
      const game = { ...stintGame(), absentIds: ['p3', 'p4'] };
      render(<PlanFieldView game={game} players={players} onAssign={jest.fn()} onSetSubPlayer={jest.fn()} />);
      fireEvent.click(screen.getByRole('button', { name: "12' Sam (GK)" }));
      expect(screen.queryByText('Already in this game')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Max/ })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^Kai/ })).toBeInTheDocument();
    });

    it('tapping an in-game player sets the stint - no whole-game swap', () => {
      const onSetSubPlayer = jest.fn();
      const onSwapPlayers = jest.fn();
      render(
        <PlanFieldView
          game={stintGame()}
          players={players}
          onAssign={jest.fn()}
          onSetSubPlayer={onSetSubPlayer}
          onSwapPlayers={onSwapPlayers}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: "12' Sam (GK)" }));
      const inGame = screen.getByTestId('plan-stint-in-game');
      fireEvent.click(inGame.querySelector('button') as HTMLButtonElement);
      expect(onSetSubPlayer).toHaveBeenCalledWith('x1', 'p3');
      expect(onSwapPlayers).not.toHaveBeenCalled();
    });

    /**
     * Owner, 2026-12-05: field taps always swap. A stint and a player on the
     * pitch trade whole games in EITHER tap order - nobody drops out.
     * @critical
     */
    it('a stint and a player disc on the field swap whole games, in either order', () => {
      const onSetSubPlayer = jest.fn();
      const onSwapPlayers = jest.fn();
      render(
        <PlanFieldView
          game={stintGame()}
          players={players}
          onAssign={jest.fn()}
          onSetSubPlayer={onSetSubPlayer}
          onSwapPlayers={onSwapPlayers}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: "12' Sam (GK)" }));
      fireEvent.click(screen.getByRole('button', { name: '#1: Jo' }));
      expect(onSwapPlayers).toHaveBeenLastCalledWith('p2', 'p3');
      fireEvent.click(screen.getByRole('button', { name: '#1: Jo' }));
      fireEvent.click(screen.getByRole('button', { name: "12' Sam (GK)" }));
      expect(onSwapPlayers).toHaveBeenLastCalledWith('p3', 'p2');
      expect(onSetSubPlayer).not.toHaveBeenCalled();
    });

    it('a "?" stint and a player on the field: the player fills it, in either order', () => {
      const onSetSubPlayer = jest.fn();
      const onSwapPlayers = jest.fn();
      const game = { ...stintGame(), subs: [{ id: 'x1', slotId: 'gk', timeSeconds: 720, inPlayerId: null }] };
      render(
        <PlanFieldView
          game={game}
          players={players}
          onAssign={jest.fn()}
          onSetSubPlayer={onSetSubPlayer}
          onSwapPlayers={onSwapPlayers}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: "12' ? (GK)" }));
      fireEvent.click(screen.getByRole('button', { name: '#1: Jo' }));
      expect(onSetSubPlayer).toHaveBeenLastCalledWith('x1', 'p3');
      fireEvent.click(screen.getByRole('button', { name: '#1: Jo' }));
      fireEvent.click(screen.getByRole('button', { name: "12' ? (GK)" }));
      expect(onSetSubPlayer).toHaveBeenCalledTimes(2);
      expect(onSetSubPlayer).toHaveBeenLastCalledWith('x1', 'p3');
      expect(onSwapPlayers).not.toHaveBeenCalled();
    });

    /** Review repro (2026-12-05): a selection must not act on a stale stint player. */
    it('a stint changed while selected (Sub…) swaps its CURRENT player', () => {
      const onSwapPlayers = jest.fn();
      const game = {
        ...stintGame(),
        subs: [
          { id: 'x1', slotId: 'gk', timeSeconds: 720, inPlayerId: 'p2' },
          { id: 'x2', slotId: 's0', timeSeconds: 900, inPlayerId: 'p4' },
        ],
      };
      const { rerender } = render(
        <PlanFieldView game={game} players={players} onAssign={jest.fn()} onSwapPlayers={onSwapPlayers} />,
      );
      fireEvent.click(screen.getByRole('button', { name: "12' Sam (GK)" }));
      // The Sub… sheet replaces who comes on at 12': Sam -> Kai.
      const edited = { ...game, subs: game.subs.map((s) => (s.id === 'x1' ? { ...s, inPlayerId: 'p5' } : s)) };
      rerender(<PlanFieldView game={edited} players={players} onAssign={jest.fn()} onSwapPlayers={onSwapPlayers} />);
      fireEvent.click(screen.getByRole('button', { name: "15' Max (#1)" }));
      expect(onSwapPlayers).toHaveBeenCalledWith('p5', 'p4');
    });

    it('a kickoff slot selected, then another starter: still the two-starters swap', () => {
      const onSetSubPlayer = jest.fn();
      const onSwapPlayers = jest.fn();
      render(
        <PlanFieldView
          game={stintGame()}
          players={players}
          onAssign={jest.fn()}
          onSetSubPlayer={onSetSubPlayer}
          onSwapPlayers={onSwapPlayers}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'GK: Alex' }));
      fireEvent.click(screen.getByRole('button', { name: '#1: Jo' }));
      expect(onSwapPlayers).toHaveBeenCalledWith('p1', 'p3');
      expect(onSetSubPlayer).not.toHaveBeenCalled();
    });
  });

  it('Sub… is reachable from a selected STINT segment (grow an already-subbed pill)', () => {
    const onRequestSub = jest.fn();
    const game = {
      ...makeGame([{ slotId: 'gk', playerId: 'p1' }]),
      subs: [{ id: 'x1', slotId: 'gk', timeSeconds: 720, inPlayerId: 'p2' }],
    };
    render(
      <PlanFieldView game={game} players={players} onAssign={jest.fn()} onRequestSub={onRequestSub} />,
    );
    fireEvent.click(screen.getByRole('button', { name: "12' Sam (GK)" }));
    fireEvent.click(screen.getByRole('button', { name: 'Sub…' }));
    expect(onRequestSub).toHaveBeenCalledWith('gk');
  });

  it('a selected change offers "Edit sub"; its starter still offers "Sub…"', () => {
    const onEditSub = jest.fn();
    const onRequestSub = jest.fn();
    const game = {
      ...makeGame([{ slotId: 'gk', playerId: 'p1' }]),
      subs: [{ id: 'x1', slotId: 'gk', timeSeconds: 720, inPlayerId: 'p2' }],
    };
    render(
      <PlanFieldView game={game} players={players} onAssign={jest.fn()} onRequestSub={onRequestSub} onEditSub={onEditSub} onClearSlot={jest.fn()} />,
    );
    fireEvent.click(screen.getByRole('button', { name: "12' Sam (GK)" }));
    expect(screen.queryByRole('button', { name: 'Sub…' })).not.toBeInTheDocument();
    // Three actions do not fit a narrow phone: auto-fill waits for the selection to end.
    expect(screen.queryByRole('button', { name: 'Auto-fill' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Edit sub' }));
    expect(screen.getByRole('button', { name: 'Auto-fill' })).toBeInTheDocument();
    expect(onEditSub).toHaveBeenCalledWith('x1');
    // Editing let go of the change, so the next tap selects (never swaps) -
    // and on the starter, adding one more change is still there.
    expect(screen.getByRole('button', { name: "12' Sam (GK)" })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'GK: Alex' }));
    expect(screen.queryByRole('button', { name: 'Auto-fill' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sub…' }));
    expect(onRequestSub).toHaveBeenCalledWith('gk');
    expect(screen.queryByRole('button', { name: 'Edit sub' })).not.toBeInTheDocument();
  });

  it('Sub… is reachable on a STARTERLESS rotation pill', () => {
    const onRequestSub = jest.fn();
    const game = {
      ...makeGame([]),
      subs: [{ id: 'x1', slotId: 'gk', timeSeconds: 720, inPlayerId: 'p2' }],
    };
    render(
      <PlanFieldView game={game} players={players} onAssign={jest.fn()} onRequestSub={onRequestSub} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'GK: empty' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sub…' }));
    expect(onRequestSub).toHaveBeenCalledWith('gk');
  });

  it('Remove sub action deletes the selected stint', () => {
    const onRemoveSub = jest.fn();
    const game = {
      ...makeGame([{ slotId: 'gk', playerId: 'p1' }]),
      subs: [{ id: 'x1', slotId: 'gk', timeSeconds: 720, inPlayerId: 'p2' }],
    };
    render(
      <PlanFieldView game={game} players={players} onAssign={jest.fn()} onRemoveSub={onRemoveSub} />,
    );
    fireEvent.click(screen.getByRole('button', { name: "12' Sam (GK)" }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove sub' }));
    expect(onRemoveSub).toHaveBeenCalledWith('x1');
  });

  it('Clear empties the selected position INCLUDING its scheduled subs', () => {
    const onClearSlot = jest.fn();
    const game = {
      ...makeGame([{ slotId: 'gk', playerId: 'p1' }]),
      subs: [{ id: 'x1', slotId: 'gk', timeSeconds: 720, inPlayerId: 'p2' }],
    };
    render(
      <PlanFieldView game={game} players={players} onAssign={jest.fn()} onClearSlot={onClearSlot} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'GK: Alex' }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(onClearSlot).toHaveBeenCalledWith('gk');
  });

  it('Clear field lives under the bench (Clear all games moved to the Settings tab)', () => {
    const onClearAll = jest.fn();
    render(
      <PlanFieldView
        game={makeGame([{ slotId: 'gk', playerId: 'p1' }])}
        players={players}
        onAssign={jest.fn()}
        onClearAll={onClearAll}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Clear field' }));
    expect(onClearAll).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Clear all games' })).not.toBeInTheDocument();
  });

  it('Clear field hides on an empty game', () => {
    render(
      <PlanFieldView
        game={makeGame([])}
        players={players}
        onAssign={jest.fn()}
        onClearAll={jest.fn()}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Clear field' })).not.toBeInTheDocument();
  });
});

describe('PlanFieldView conflict banner (simultaneity flags)', () => {
  it('flags a player scheduled in two slots at the same minutes', () => {
    const game = {
      ...makeGame([
        { slotId: 's0', playerId: 'p1' },
        { slotId: 's1', playerId: 'p2' },
      ]),
      // Alex holds s0 all game AND comes into s1 at 12' - impossible overlap.
      subs: [{ id: 'x1', slotId: 's1', timeSeconds: 720, inPlayerId: 'p1' }],
    };
    render(<PlanFieldView game={game} players={players} onAssign={jest.fn()} />);
    const banner = screen.getByTestId('plan-conflict-banner');
    expect(banner).toHaveTextContent('Alex');
    expect(banner).toHaveTextContent("Alex is in two positions at the same time (12'-24')");
  });

  it('stays silent for a legal rotation (two players trading one slot)', () => {
    const game = {
      ...makeGame([{ slotId: 's0', playerId: 'p1' }]),
      subs: [
        { id: 'x1', slotId: 's0', timeSeconds: 480, inPlayerId: 'p2' },
        { id: 'x2', slotId: 's0', timeSeconds: 960, inPlayerId: 'p1' },
      ],
    };
    render(<PlanFieldView game={game} players={players} onAssign={jest.fn()} />);
    expect(screen.queryByTestId('plan-conflict-banner')).not.toBeInTheDocument();
  });
});


/**
 * Owner report: long chains stacked down the pitch and ran over the next
 * position's card. A chain card is now compact above two changes (or when it
 * has no room), and the whole chain expands in place on the field.
 */
describe('PlanFieldView compact chain cards', () => {
  const sub = (id: string, slotId: string, minute: number, inPlayerId: string) => ({
    id,
    slotId,
    timeSeconds: minute * 60,
    inPlayerId,
  });
  /** Five changes at #3 (5v5 2-2 s2: an empty disc beside it, ~216px of room). */
  const fiveChanges = () => [
    sub('a', 's2', 2, 'p2'),
    sub('b', 's2', 7, 'p3'),
    sub('c', 's2', 12, 'p4'),
    sub('d', 's2', 17, 'p2'),
    sub('e', 's2', 20, 'p3'),
  ];

  /** @critical - the planner is for seeing every change at a glance. */
  it('shows all three changes of a 3-change chain in one row when they fit beside it', () => {
    const game: PlanGame = {
      ...makeGame([{ slotId: 's2', playerId: 'p1' }]),
      subs: [sub('a', 's2', 2, 'p2'), sub('b', 's2', 7, 'p3'), sub('c', 's2', 12, 'p4')],
    };
    render(<PlanFieldView game={game} players={players} onAssign={jest.fn()} />);
    // The group label still carries the WHOLE chain for screen readers.
    const card = screen.getByRole('group', { name: "#3: Alex; 2' Sam, 7' Jo, 12' Max" });
    expect(within(card).getByRole('button', { name: '#3: Alex' })).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: "2' Sam (#3)" })).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: "7' Jo (#3)" })).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: "12' Max (#3)" })).toBeInTheDocument();
    expect(screen.queryByTestId('plan-chain-more')).not.toBeInTheDocument();
  });

  /** @critical - four players in a 2x2 grid instead of one long row. */
  it('draws starter + three changes as a 2x2 grid when there is room below', () => {
    const game: PlanGame = {
      ...makeGame([{ slotId: 's2', playerId: 'p1' }]),
      subs: [sub('a', 's2', 2, 'p2'), sub('b', 's2', 7, 'p3'), sub('c', 's2', 12, 'p4')],
    };
    render(<PlanFieldView game={game} players={players} onAssign={jest.fn()} />);
    const card = screen.getByRole('button', { name: '#3: Alex' }).parentElement!;
    expect(card).toHaveClass('grid', 'grid-cols-2');
    // Reading order is time order: Alex | 2' Sam / 7' Jo | 12' Max.
    expect(within(card).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      '#3: Alex',
      "2' Sam (#3)",
      "7' Jo (#3)",
      "12' Max (#3)",
    ]);
  });

  /** @edge-case - ST sits 0.14 above CAM: no room below for a grid's second row. */
  it('keeps one row (no grid) when the slot below is too close', () => {
    const game: PlanGame = {
      ...makeGame([{ slotId: 's6', playerId: 'p1' }]),
      formationId: '8v8-2-1-2-1-1',
      subs: [sub('a', 's6', 6, 'p2'), sub('b', 's6', 12, 'p3'), sub('c', 's6', 18, 'p4')],
    };
    render(<PlanFieldView game={game} players={players} onAssign={jest.fn()} />);
    const card = screen.getByRole('button', { name: '#7: Alex' }).parentElement!;
    expect(card).not.toHaveClass('grid');
    expect(card).toHaveClass('rounded-full');
  });

  /** The badge of a grid sits beside it (never over a cell) and still opens the full chain. */
  it('puts the "+N" badge of a grid just outside its right edge', () => {
    const game: PlanGame = { ...makeGame([{ slotId: 's2', playerId: 'p1' }]), subs: fiveChanges() };
    render(<PlanFieldView game={game} players={players} onAssign={jest.fn()} />);
    expect(screen.getByRole('button', { name: '#3: Alex' }).parentElement).toHaveClass('grid');
    const more = screen.getByTestId('plan-chain-more');
    expect(more).toHaveClass('absolute', 'left-full');
    expect(more).toHaveTextContent('+2');
    fireEvent.click(more);
    expect(screen.getByRole('dialog', { name: 'LAM: substitutions' })).toBeInTheDocument();
  });

  /** @critical */
  it('shows the first three of five changes and "+2" for the rest', () => {
    const game: PlanGame = { ...makeGame([{ slotId: 's2', playerId: 'p1' }]), subs: fiveChanges() };
    render(<PlanFieldView game={game} players={players} onAssign={jest.fn()} />);
    expect(screen.getByRole('button', { name: "2' Sam (#3)" })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: "7' Jo (#3)" })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: "12' Max (#3)" })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: "17' Sam (#3)" })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: "20' Jo (#3)" })).not.toBeInTheDocument();
    const more = screen.getByRole('button', { name: '#3: 5 changes, show all' });
    expect(more).toHaveTextContent('+2');
    expect(more).toHaveAttribute('aria-haspopup', 'dialog');
    expect(more).toHaveAttribute('aria-expanded', 'false');
  });

  it('keeps a two-change chain stacked in full when there is room below it', () => {
    const game: PlanGame = {
      ...makeGame([{ slotId: 's2', playerId: 'p1' }]),
      subs: [sub('a', 's2', 6, 'p2'), sub('b', 's2', 12, 'p3')],
    };
    render(<PlanFieldView game={game} players={players} onAssign={jest.fn()} />);
    expect(screen.getByRole('button', { name: "6' Sam (#3)" })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: "12' Jo (#3)" })).toBeInTheDocument();
    expect(screen.queryByTestId('plan-chain-more')).not.toBeInTheDocument();
  });

  /**
   * @edge-case - ST sits 0.14 above CAM in the 8v8 2-1-2-1-1: a column does
   * not fit, but there is room beside ST, so both changes show in one row.
   * (Owner report: it read "Jooa | 10' Jimi | +1".)
   */
  it('shows a two-change chain in one row when the slot below is too close for a column', () => {
    const game: PlanGame = {
      ...makeGame([{ slotId: 's6', playerId: 'p1' }]),
      formationId: '8v8-2-1-2-1-1',
      subs: [sub('a', 's6', 6, 'p2'), sub('b', 's6', 12, 'p3')],
    };
    render(<PlanFieldView game={game} players={players} onAssign={jest.fn()} />);
    expect(screen.getByRole('button', { name: "6' Sam (#7)" })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: "12' Jo (#7)" })).toBeInTheDocument();
    expect(screen.queryByTestId('plan-chain-more')).not.toBeInTheDocument();
  });

  /** @critical - the compact card grows in place on the field; no sheet over it. */
  it('expands the full chain in place on the field and closes it on a tap elsewhere on the field', () => {
    const game: PlanGame = { ...makeGame([{ slotId: 's2', playerId: 'p1' }]), subs: fiveChanges() };
    const onAssign = jest.fn();
    render(
      <PlanFieldView
        game={game}
        players={players}
        onAssign={onAssign}
        minutesByPlayer={{ p1: { minutes: 20, ratio: 1 } }}
      />,
    );
    const more = screen.getByRole('button', { name: '#3: 5 changes, show all' });
    fireEvent.click(more);
    expect(more).toHaveAttribute('aria-expanded', 'true');
    const dialog = screen.getByRole('dialog', { name: 'LAM: substitutions' });
    // In place: inside the pitch, beside the position cards - not portaled out.
    expect(dialog.parentElement).toBe(more.closest('[role="group"]')!.parentElement);
    expect(dialog).toHaveFocus();
    const rows = within(dialog).getAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual([
      "StartAlex20'",
      "2'Sam",
      "7'Jo",
      "12'Max",
      "17'Sam",
      "20'Jo",
    ]);

    fireEvent.click(screen.getByTestId('plan-chain-backdrop'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // The closing tap did nothing else.
    expect(onAssign).not.toHaveBeenCalled();
    expect(more).toHaveAttribute('aria-expanded', 'false');
  });

  it('dims every other position while a chain is expanded', () => {
    const game: PlanGame = {
      ...makeGame([
        { slotId: 's2', playerId: 'p1' },
        { slotId: 's0', playerId: 'p5' },
      ]),
      subs: fiveChanges(),
    };
    render(<PlanFieldView game={game} players={players} onAssign={jest.fn()} />);
    const otherDisc = () => screen.getByRole('button', { name: '#1: Kai' }).parentElement!;
    const ownCard = () => screen.getByTestId('plan-chain-more').closest('[role="group"]')!;
    expect(otherDisc()).not.toHaveClass('opacity-30');
    fireEvent.click(screen.getByTestId('plan-chain-more'));
    expect(otherDisc()).toHaveClass('opacity-30');
    expect(ownCard()).not.toHaveClass('opacity-30');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(otherDisc()).not.toHaveClass('opacity-30');
  });

  /**
   * Regression: the heading read "#7 · vaihdot" - an internal slot number. It
   * names the position (ST) like everything else a coach reads.
   * @critical
   */
  it('heads the expanded chain with the position label, not the slot number', () => {
    const game: PlanGame = {
      ...makeGame([{ slotId: 's6', playerId: 'p1' }]),
      formationId: '8v8-2-1-2-1-1',
      subs: [sub('a', 's6', 6, 'p2'), sub('b', 's6', 12, 'p3'), sub('c', 's6', 18, 'p4'), sub('d', 's6', 24, 'p5')],
    };
    render(<PlanFieldView game={game} players={players} onAssign={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '#7: 4 changes, show all' }));
    const dialog = screen.getByRole('dialog', { name: 'ST: substitutions' });
    expect(within(dialog).getByRole('heading')).toHaveTextContent(/^ST$/);
    expect(dialog).not.toHaveTextContent('#7');
  });

  it('closes the expanded chain from its close button', () => {
    const game: PlanGame = { ...makeGame([{ slotId: 's2', playerId: 'p1' }]), subs: fiveChanges() };
    render(<PlanFieldView game={game} players={players} onAssign={jest.fn()} />);
    fireEvent.click(screen.getByTestId('plan-chain-more'));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  /**
   * Select-and-place still reaches a stint hidden behind the badge: it takes
   * the row's last shown place (time order kept), then a spot places it.
   */
  it('picking a hidden stint in the expanded chain selects it, then a spot places it', () => {
    const onMoveSub = jest.fn();
    const game: PlanGame = { ...makeGame([{ slotId: 's2', playerId: 'p1' }]), subs: fiveChanges() };
    render(
      <PlanFieldView
        game={game}
        players={players}
        onAssign={jest.fn()}
        onRemoveSub={jest.fn()}
        onMoveSub={onMoveSub}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '#3: 5 changes, show all' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /20'.*Jo/ }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: "20' Jo (#3)" })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: "2' Sam (#3)" })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: "12' Max (#3)" })).not.toBeInTheDocument();
    // ...then press an empty spot: the stint moves there.
    fireEvent.click(screen.getByRole('button', { name: '#1: empty' }));
    expect(onMoveSub).toHaveBeenCalledWith('e', 's0');
  });
});

/**
 * Audit bug 2 (owner principle: nothing creates or deletes a substitution the
 * coach did not ask for). Toor comes on at 20' for Roope; Petrus is marked
 * absent, leaving his kickoff spot empty. Auto-fill used to put Toor there -
 * deleting his planned sub, so Roope played 40' and four players 0'.
 * @critical
 */
describe('PlanFieldView: players coming on as a sub are not on the bench', () => {
  const roster: PlanPlayer[] = ['Gk', 'Aku', 'Bert', 'Cid', 'Roope', 'Petrus', 'Dan', 'Eno', 'Toor', 'Zed'].map((n) => ({
    id: n.toLowerCase(),
    name: n,
  }));
  const starters = ['gk', 'aku', 'bert', 'cid', 'roope', null, 'dan', 'eno'];
  const game: PlanGame = {
    id: 'g',
    label: 'G',
    formationId: '8v8-3-3-1',
    numberOfPeriods: 2,
    periodMinutes: 20,
    included: true,
    absentIds: ['petrus'],
    startingSlots: ['gk', 's0', 's1', 's2', 's3', 's4', 's5', 's6'].map((slotId, i) => ({ slotId, playerId: starters[i] })),
    subs: [{ id: 'sT', slotId: 's3', timeSeconds: 1200, inPlayerId: 'toor' }],
  };

  it('Auto-fill fills the gap from the true bench and leaves the planned sub alone', () => {
    const onAssign = jest.fn();
    render(<PlanFieldView game={game} players={roster} onAssign={onAssign} />);
    fireEvent.click(screen.getByRole('button', { name: 'Auto-fill' }));
    expect(onAssign).toHaveBeenCalledTimes(1);
    expect(onAssign).toHaveBeenCalledWith('s4', 'zed');
  });

  it('a bench tap never picks Toor; he is listed under "Coming on as a sub" with his minute', () => {
    const onAssign = jest.fn();
    render(<PlanFieldView game={game} players={roster} onAssign={onAssign} />);
    const comingOn = screen.getByTestId('plan-coming-on');
    expect(within(comingOn).getByRole('button', { name: /^Toor/ })).toHaveAccessibleName(/Comes on as a sub at 20'/);
    expect(within(comingOn).getByText("in 20'")).toBeInTheDocument();
    expect(within(comingOn).getByRole('button', { name: /^Toor/ })).toBeDisabled();
    expect(within(comingOn).queryByRole('button', { name: /^Zed/ })).not.toBeInTheDocument();
  });

  it('with a held position selected, tapping Toor swaps the two players whole-game', () => {
    const onSwapPlayers = jest.fn();
    render(<PlanFieldView game={game} players={roster} onAssign={jest.fn()} onSwapPlayers={onSwapPlayers} />);
    fireEvent.click(screen.getByRole('button', { name: /^#7: Eno/ }));
    fireEvent.click(within(screen.getByTestId('plan-coming-on')).getByRole('button', { name: /^Toor/ }));
    expect(onSwapPlayers).toHaveBeenCalledWith('eno', 'toor');
  });
});

/** Owner's final review 2026-12-30: the selected part of a divided position was only weakly visible. */
describe('PlanFieldView: the selected part of a divided position', () => {
  it('glows whole (the pill does not clip it), starter and change alike', () => {
    const game: PlanGame = {
      ...makeGame([{ slotId: 's0', playerId: 'p1' }] as PlanGame['startingSlots']),
      subs: [{ id: 'sub1', timeSeconds: 360, slotId: 's0', inPlayerId: 'p2' }] as PlanGame['subs'],
    };
    render(<PlanFieldView game={game} players={players} onAssign={jest.fn()} />);
    const starter = screen.getAllByRole('button', { name: /: Alex$/ })[0];
    const change = screen.getByRole('button', { name: /^6' Sam/ });
    expect(starter.parentElement).not.toHaveClass('overflow-hidden');
    for (const [on, off] of [[starter, change], [change, starter]]) {
      fireEvent.click(on);
      if (on.getAttribute('aria-pressed') !== 'true') fireEvent.click(on);
      expect(on).toHaveAttribute('aria-pressed', 'true');
      expect(on.style.boxShadow).toContain('--color-action');
      expect(off.style.boxShadow).toBe('');
      fireEvent.click(on); // let go
    }
  });
});
