import React from 'react';
import '@testing-library/jest-dom';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import PlanBalanceView from './PlanBalanceView';
import type { PlaytimePlan, PlanGame } from '@/utils/playtimePlanner/types';

const interpolate = (template: string, options?: Record<string, unknown>): string =>
  options
    ? template.replace(/\{\{(\w+)\}\}/g, (_m, k) => (options[k] !== undefined ? String(options[k]) : `{{${k}}}`))
    : template;

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_k: string, dv?: string | Record<string, unknown>, opts?: Record<string, unknown>) => {
      // String default-value form: t(key, 'default', opts).
      if (typeof dv === 'string') return interpolate(dv, opts);
      // Options-object form incl. i18next plurals: t(key, { count, defaultValue_one, defaultValue_other }).
      const o = (dv ?? {}) as Record<string, unknown>;
      const template =
        o.count === 1 && typeof o.defaultValue_one === 'string'
          ? o.defaultValue_one
          : typeof o.defaultValue_other === 'string'
            ? o.defaultValue_other
            : typeof o.defaultValue === 'string'
              ? o.defaultValue
              : '';
      return interpolate(template, o);
    },
  }),
}));

// One 24-min game, 5v5-2-2 (5 slots). Alex plays the whole game as GK; the four
// others never take the field -> Alex at 100% of a 24' fair share, the rest at 0%.
const game = (overrides: Partial<PlanGame> = {}): PlanGame => ({
  id: 'g1',
  label: 'Game 1',
  formationId: '5v5-2-2',
  numberOfPeriods: 2,
  periodMinutes: 12,
  included: true,
  startingSlots: [{ slotId: 'gk', playerId: 'p1' }],
  subs: [],
  ...overrides,
});

const plan = (games: PlanGame[]): PlaytimePlan => ({
  id: 'p',
  name: 'Plan',
  version: 1,
  createdAt: 'x',
  updatedAt: 'x',
  players: [
    { id: 'p1', name: 'Alex' },
    { id: 'p2', name: 'Sam' },
    { id: 'p3', name: 'Jo' },
    { id: 'p4', name: 'Max' },
    { id: 'p5', name: 'Kai' },
  ],
  games,
});

afterEach(() => cleanup());

const noop = () => {};

describe('PlanBalanceView', () => {
  it('shows the fair share and counted games', () => {
    render(<PlanBalanceView plan={plan([game()])} onToggleHighlight={noop} onReplaceHighlights={noop} />);
    expect(screen.getByText(/Shared evenly 24' \/ player/)).toBeInTheDocument();
    expect(screen.getByText(/· 1 games/)).toBeInTheDocument();
  });

  /** A tournament day had its warning here, but the button that helps on another tab. */
  it('the lineups can be suggested from next to the warnings', () => {
    const onSuggest = jest.fn();
    const { rerender } = render(<PlanBalanceView plan={plan([game()])} onToggleHighlight={noop} onReplaceHighlights={noop} onSuggest={onSuggest} />);
    fireEvent.click(screen.getByTestId('balance-suggest'));
    expect(onSuggest).toHaveBeenCalledTimes(1);
    rerender(<PlanBalanceView plan={plan([game()])} onToggleHighlight={noop} onReplaceHighlights={noop} />);
    expect(screen.queryByTestId('balance-suggest')).not.toBeInTheDocument();
  });

  it('Positions read: shows each player’s zone breakdown and flags single-position players', () => {
    render(<PlanBalanceView plan={plan([game()])} onToggleHighlight={noop} onReplaceHighlights={noop} />);
    // Default mode is Minutes; the position breakdown is not shown yet.
    expect(screen.queryByText(/GK 24'/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Zones' }));

    // Alex plays the whole 24' game in goal -> one GK zone worth 24 minutes,
    // and the single-position variety flag.
    expect(screen.getByText(/GK 24'/)).toBeInTheDocument();
    expect(screen.getByText(/only one position/)).toBeInTheDocument();
  });

  it('Roles read: two same-zone roles show as distinct positions with a role count', () => {
    // Alex plays LDM in one game and RDM in the next - both midfield (one zone),
    // two distinct roles. The Roles sub-view must surface both.
    const p = plan([
      game({ id: 'g1', startingSlots: [{ slotId: 's0', playerId: 'p1' }] }),
      game({ id: 'g2', startingSlots: [{ slotId: 's1', playerId: 'p1' }] }),
    ]);
    render(<PlanBalanceView plan={p} onToggleHighlight={noop} onReplaceHighlights={noop} />);
    // One three-way switch: Minutes / Zones / Roles.
    fireEvent.click(screen.getByRole('tab', { name: 'Roles' }));

    expect(screen.getByText(/LDM 24'/)).toBeInTheDocument();
    expect(screen.getByText(/RDM 24'/)).toBeInTheDocument();
    expect(screen.getByText(/2 roles/)).toBeInTheDocument();
  });

  it('Roles count is singular for a one-role player (1 role, not "1 roles")', () => {
    // Alex plays only goalkeeper -> exactly one role; the count must read "1 role".
    render(<PlanBalanceView plan={plan([game()])} onToggleHighlight={noop} onReplaceHighlights={noop} />);
    // One three-way switch: Minutes / Zones / Roles.
    fireEvent.click(screen.getByRole('tab', { name: 'Roles' }));
    expect(screen.getByText(/^1 role$/)).toBeInTheDocument();
    expect(screen.queryByText(/1 roles/)).not.toBeInTheDocument();
  });

  it('renders whole-colour player chips sorted least-played first, tap toggles highlight', () => {
    const onToggleHighlight = jest.fn();
    render(
      <PlanBalanceView plan={plan([game()])} onToggleHighlight={onToggleHighlight} onReplaceHighlights={noop} />,
    );
    // Alex (24') sorts LAST; a zero-minute player leads the grid.
    const chips = screen.getAllByRole('button', { name: /'\s*$/ }).filter((b) => b.getAttribute('aria-pressed') !== null);
    expect(chips[chips.length - 1]).toHaveTextContent("Alex");
    expect(chips[chips.length - 1]).toHaveTextContent("24'");
    fireEvent.click(chips[0]);
    expect(onToggleHighlight).toHaveBeenCalled();
  });

  it('surfaces the zero-minutes warning and taps it into the highlight selection', () => {
    const onReplaceHighlights = jest.fn();
    render(
      <PlanBalanceView plan={plan([game()])} onToggleHighlight={noop} onReplaceHighlights={onReplaceHighlights} />,
    );
    // Four players never take the field in the only included game.
    const warning = screen.getByRole('button', { name: /4 players with 0 minutes/ });
    expect(warning).toHaveTextContent('Jo (G1)');
    expect(warning).toHaveTextContent('+1'); // capped at 3 names, the rest counted
    fireEvent.click(warning);
    expect(onReplaceHighlights).toHaveBeenCalledWith(expect.arrayContaining(['p2', 'p3', 'p4', 'p5']));
  });

  /**
   * The keeper plays every minute because of the position: counted in, the
   * view called an even lineup uneven and advised rotating keepers.
   * @critical
   */
  describe('the keeper beside the outfield players', () => {
    const show = (games: PlanGame[]) =>
      render(<PlanBalanceView plan={plan(games)} onToggleHighlight={noop} onReplaceHighlights={noop} />);
    const field = (...ids: string[]) => ids.map((playerId, i) => ({ slotId: `s${i}`, playerId }));
    const keeper = { slotId: 'gk', playerId: 'p1' };

    it('an even outfield: the keeper minutes and the outfield minutes as two plain facts', () => {
      show([game({ startingSlots: [keeper, ...field('p2', 'p3', 'p4', 'p5')] })]);
      const note = screen.getByRole('button', { name: /Goalkeeper Alex 24 min/ });
      expect(note).toHaveTextContent("Outfield players 24' each");
      expect(screen.queryByText(/rotat/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/min spread/)).not.toBeInTheDocument();
    });

    it('a small outfield gap is shown without the keeper in it', () => {
      const half = game({
        periodMinutes: 15,
        startingSlots: [keeper, ...field('p2', 'p3', 'p4')],
        subs: [{ id: 'x', slotId: 's0', timeSeconds: 15 * 60, inPlayerId: 'p5' }, { id: 'y', slotId: 's1', timeSeconds: 20 * 60, inPlayerId: 'p2' }],
      });
      // Sam 15+10, Jo 20, Max 30, Kai 15: 15 between Max and Kai; Alex's 30 is apart.
      show([half]);
      expect(screen.getByRole('button', { name: /Goalkeeper Alex 30 min/ })).toHaveTextContent(
        "Outfield players 15'–30', 15 min apart",
      );
    });

    it('a big outfield gap names outfield players only, the keeper minutes after them', () => {
      show([game({ startingSlots: [keeper, ...field('p2', 'p3', 'p4')] })]);
      const note = screen.getByRole('button', { name: /Outfield players 0'–24', 24 min apart/ });
      expect(note).toHaveTextContent('Least: Kai');
      expect(note).not.toHaveTextContent('Most: Alex');
      expect(note).toHaveTextContent('Goalkeeper Alex 24 min');
    });

    it('two keepers who share the game count as everybody else', () => {
      show([
        game({
          startingSlots: [keeper, ...field('p2', 'p3', 'p4', 'p5')],
          subs: [
            { id: 'x', slotId: 'gk', timeSeconds: 12 * 60, inPlayerId: 'p2' },
            { id: 'y', slotId: 's0', timeSeconds: 12 * 60, inPlayerId: 'p1' },
          ],
        }),
      ]);
      expect(screen.queryByText(/Goalkeeper/)).not.toBeInTheDocument();
    });
  });

  it('shows the worst-off focus card by default with per-game tiles (position + minutes)', () => {
    render(
      <PlanBalanceView plan={plan([game()])} onToggleHighlight={noop} onReplaceHighlights={noop} />,
    );
    // Default focus = least-played (Jo sorts first among the 0' players): the
    // card is the only place the %-of-share line renders.
    expect(screen.getByText(/0% of share · -24 min vs own share/)).toBeInTheDocument();
    // Jo appears twice: his chip and his focus card.
    expect(screen.getAllByText('Jo')).toHaveLength(2);
    // Tile: G1 label + em dash position (never plays).
    expect(screen.getByText('G1')).toBeInTheDocument();
    expect(screen.getByText('—')).toBeInTheDocument();
  });

  it('stacks one focus card per highlighted player with %-of-share and delta', () => {
    render(
      <PlanBalanceView
        plan={plan([game()])}
        highlightPlayerIds={['p1', 'p2']}
        onToggleHighlight={noop}
        onReplaceHighlights={noop}
      />,
    );
    // Alex: full game = 100% of share, on own share; his tile names the GK slot.
    expect(screen.getByText(/100% of share · on own share/)).toBeInTheDocument();
    expect(screen.getByText(/0% of share · -24 min vs own share/)).toBeInTheDocument();
    expect(screen.getByText('GK')).toBeInTheDocument();
  });

  it('focus tiles jump to the game lineup when onOpenGame is provided', () => {
    const onOpenGame = jest.fn();
    render(
      <PlanBalanceView
        plan={plan([game()])}
        onToggleHighlight={noop}
        onReplaceHighlights={noop}
        onOpenGame={onOpenGame}
      />,
    );
    // The tile carries the game's full label as its title (warning buttons also
    // mention G1, so disambiguate by title).
    fireEvent.click(screen.getByTitle('Game 1'));
    expect(onOpenGame).toHaveBeenCalledWith('g1');
  });

  it('a player absent from every game neither triggers the spread warning nor becomes the default focus', () => {
    // p2-p4 each play the full 24' (equal), p5 never plays anywhere, p1 keeps
    // goal. Kai (p5) is marked absent from the only game: his 0 minutes are a
    // DECISION, so the 24-min spread against him must not raise the warning,
    // and the default "worst-off" focus must be a participant instead.
    const g = game({
      startingSlots: [
        { slotId: 'gk', playerId: 'p1' },
        { slotId: 's0', playerId: 'p2' },
        { slotId: 's1', playerId: 'p3' },
        { slotId: 's2', playerId: 'p4' },
      ],
      absentIds: ['p5'],
    });
    render(<PlanBalanceView plan={plan([g])} onToggleHighlight={noop} onReplaceHighlights={noop} />);
    expect(screen.queryByText(/min spread/)).not.toBeInTheDocument();
    // Kai appears once (his chip) - NOT twice (chip + default focus card).
    expect(screen.getAllByText('Kai')).toHaveLength(1);
  });

  it('reports no games counted when none are included', () => {
    render(
      <PlanBalanceView plan={plan([game({ included: false })])} onToggleHighlight={noop} onReplaceHighlights={noop} />,
    );
    expect(screen.getByText('No games counted yet. Mark games as included.')).toBeInTheDocument();
  });
});

describe('zero-minutes warning split (rotation vs forgotten)', () => {
  const players = Array.from({ length: 4 }, (_, i) => ({ id: `p${i}`, name: `P${i}` }));
  const mkGame = (id: string, starters: string[]): PlanGame => ({
    id,
    label: id,
    formationId: '5v5-2-2',
    numberOfPeriods: 2,
    periodMinutes: 10,
    included: true,
    startingSlots: starters.map((pid, i) => ({ slotId: i === 0 ? 'gk' : `s${i - 1}`, playerId: pid })),
    subs: [],
  });

  it('rotated starters (everyone plays somewhere) -> neutral sits-out note, NO red alarm', () => {
    // G1 starts p0,p1; G2 starts p2,p3 - every player sits out one full game
    // but everyone has minutes. The old combined warning shouted "4 players
    // with 0 minutes" at a fully-used roster.
    const plan = {
      id: 'x', name: 'X', version: 1, createdAt: 'x', updatedAt: 'x',
      players,
      games: [mkGame('g1', ['p0', 'p1']), mkGame('g2', ['p2', 'p3'])],
    };
    render(
      <PlanBalanceView plan={plan as never} onToggleHighlight={jest.fn()} onReplaceHighlights={jest.fn()} />,
    );
    expect(screen.queryByText(/players with 0 minutes/)).not.toBeInTheDocument();
    expect(screen.getByText('4 players sit out a full game')).toBeInTheDocument();
  });

  it('a player with NO minutes anywhere still raises the red alarm', () => {
    const plan = {
      id: 'x', name: 'X', version: 1, createdAt: 'x', updatedAt: 'x',
      players,
      games: [mkGame('g1', ['p0', 'p1']), mkGame('g2', ['p0', 'p1'])],
    };
    render(
      <PlanBalanceView plan={plan as never} onToggleHighlight={jest.fn()} onReplaceHighlights={jest.fn()} />,
    );
    expect(screen.getByText('2 players with 0 minutes')).toBeInTheDocument();
  });
});
