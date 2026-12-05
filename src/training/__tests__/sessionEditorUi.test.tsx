import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { drill, session } from '../../../tests/fixtures/training';
import SessionEditor from '../SessionEditor';
import TrainingHomePanel from '../TrainingHomePanel';
import { NextTrainingCard, TrainingWeekStrip, slimWhen, stripHeading } from '../TrainingThisWeek';
import type { TrainingSession } from '../types';
import type { TFunction } from 'i18next';

const mockT = (key: string, fallback?: string | Record<string, unknown>, options?: Record<string, unknown>) => {
  const text = typeof fallback === 'string' ? fallback : key;
  const vars = typeof fallback === 'object' ? fallback : options;
  if (!vars) return text;
  return text.replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String(vars[name] ?? ''));
};
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockT }) }));

const mockShowToast = jest.fn();
jest.mock('@/contexts/ToastProvider', () => ({ useToast: () => ({ showToast: mockShowToast }) }));

const mockDrills = [drill(), drill({ id: 'drill_2', name: 'Passing square', durationMinutes: 10, isFavorite: true })];
jest.mock('../useDrills', () => ({
  useDrills: () => ({ drills: mockDrills, isLoading: false, isError: false, save: jest.fn(), remove: jest.fn() }),
}));
const mockRoster = ['Aino', 'Bea', 'Cia', 'Dani', 'Eli', 'Fia'].map((name, i) => ({ id: `p${i + 1}`, name }));
jest.mock('@/hooks/useTeamQueries', () => ({
  useTeamsQuery: () => ({ data: [{ id: 'team_1', name: 'PEPO P10' }, { id: 'team_2', name: 'PEPO T11' }] }),
  useTeamRosterQuery: (teamId: string | null) => ({ data: teamId ? mockRoster : [] }),
}));
jest.mock('@/hooks/usePersonnel', () => ({ usePersonnel: () => ({ data: [{ id: 'c1', name: 'Ville', role: 'head_coach' }, { id: 'c2', name: 'Sanna', role: 'assistant_coach' }] }) }));
jest.mock('@/hooks/useWakeLock', () => ({ useWakeLock: () => ({ syncWakeLock: jest.fn().mockResolvedValue(undefined) }) }));
jest.mock('@/hooks/useKnownVenues', () => ({ useKnownVenues: () => [{ name: 'Kimpinen' }] }));
/** The coach's warm-up plan (the real hook is tested on its own). */
let mockWarmupPlan: { sections: { id: string; title: string; content: string }[] } | undefined = {
  sections: [
    { id: 'w1', title: 'Kokoontuminen', content: 'Päivän ohjelma' },
    { id: 'w2', title: 'Pallotyöskentely', content: '• Parit\n• Maalivahdit' },
  ],
};
jest.mock('@/hooks/useWarmupPlan', () => ({ useWarmupPlan: () => ({ plan: mockWarmupPlan }) }));

let mockSessions: TrainingSession[] = [];
const mockSave = jest.fn();
const mockRemove = jest.fn();
jest.mock('../useTrainingSessions', () => ({
  useTrainingSessions: () => ({ sessions: mockSessions, isLoading: false, isError: false, save: mockSave, remove: mockRemove }),
}));

const blank = (overrides: Partial<TrainingSession> = {}) => session({ blocks: [], attendance: [], durationMinutes: 60, theme: undefined, ...overrides });

const renderEditor = (s: TrainingSession, isNew = true) => {
  const onSave = jest.fn().mockResolvedValue(true);
  const onDelete = jest.fn().mockResolvedValue(true);
  const onClose = jest.fn();
  render(<SessionEditor session={s} isNew={isNew} onSave={onSave} onDelete={isNew ? undefined : onDelete} onClose={onClose} />);
  return { onSave, onDelete, onClose };
};

const blockTypes = () => screen.queryAllByTestId('session-block').map((b) => b.getAttribute('data-block-type'));
const blockNumbers = () => screen.queryAllByTestId('block-number').map((n) => n.textContent);

beforeEach(() => {
  jest.clearAllMocks();
  mockSessions = [];
});

describe('SessionEditor: blocks', () => {
  /** @critical A2: add drill / free / stations blocks, reorder with buttons, total vs planned. */
  it('adds a drill, a free block and stations; reorders; shows the total against the planned length', async () => {
    const { onSave } = renderEditor(blank());
    expect(screen.getByTestId('session-no-blocks')).toBeInTheDocument();

    // A library drill: one tap on "Drill", one tap on the drill.
    fireEvent.click(screen.getByTestId('add-drill'));
    const picker = screen.getByTestId('drill-picker');
    // Favourites first.
    expect(within(picker).getAllByTestId('drill-picker-item')[0]).toHaveTextContent('Passing square');
    fireEvent.click(within(picker).getAllByTestId('drill-picker-item')[1]);
    expect(screen.queryByTestId('drill-picker')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('add-free'));
    fireEvent.change(screen.getByTestId('block-title'), { target: { value: 'Pelit' } });
    fireEvent.click(screen.getByTestId('add-stations'));
    expect(blockTypes()).toEqual(['activity', 'activity', 'stations']);
    expect(blockNumbers()).toEqual(['1', '2', '3']);

    // 12 (drill) + 15 (free) + 3 x 8 (stations) = 51 of 60.
    expect(screen.getByTestId('session-total-minutes')).toHaveTextContent('51 / 60 min');
    expect(screen.getByTestId('session-balance')).toHaveTextContent('9 min unplanned');

    // Free block one longer by 10: over the planned length.
    const free = screen.getAllByTestId('session-block')[1];
    fireEvent.click(within(free).getByTestId('block-minutes-more'));
    fireEvent.click(within(free).getByTestId('block-minutes-more'));
    expect(screen.getByTestId('session-balance')).toHaveTextContent('1 min over');

    // Move the stations block to the top: up twice. The first block's "up" is disabled.
    const stations = () => screen.getAllByTestId('session-block')[2];
    fireEvent.click(within(stations()).getByTestId('block-up'));
    fireEvent.click(within(screen.getAllByTestId('session-block')[1]).getByTestId('block-up'));
    expect(blockTypes()).toEqual(['stations', 'activity', 'activity']);
    expect(within(screen.getAllByTestId('session-block')[0]).getByTestId('block-up')).toBeDisabled();
    // The number on each block is its position, 1..n, also after moving.
    expect(blockNumbers()).toEqual(['1', '2', '3']);

    // Remove the drill block.
    fireEvent.click(within(screen.getAllByTestId('session-block')[1]).getByTestId('block-remove'));
    expect(blockTypes()).toEqual(['stations', 'activity']);

    await act(async () => {
      fireEvent.click(screen.getByTestId('session-save'));
    });
    const saved: TrainingSession = onSave.mock.calls[0][0];
    expect(saved.blocks.map((b) => b.type)).toEqual(['stations', 'activity']);
    expect(saved.blocks[1]).toMatchObject({ type: 'activity', drillId: null, title: 'Pelit', minutes: 25 });
  });

  it('place from the venue book, theme and time are saved; blank text is dropped', async () => {
    const { onSave, onClose } = renderEditor(blank());
    // "+ New" opens the text field, which still completes from the venue book.
    expect(screen.queryByTestId('session-place')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('session-place-new'));
    expect(document.querySelector('#session-place-venues option[value="Kimpinen"]')).not.toBeNull();
    fireEvent.change(screen.getByTestId('session-place'), { target: { value: 'Kimpinen' } });
    fireEvent.change(screen.getByTestId('session-theme'), { target: { value: '   ' } });
    fireEvent.change(screen.getByTestId('session-time'), { target: { value: '17:30' } });
    fireEvent.change(screen.getByTestId('session-team'), { target: { value: 'team_2' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('session-save'));
    });
    const saved: TrainingSession = onSave.mock.calls[0][0];
    expect(saved).toMatchObject({ location: 'Kimpinen', startTime: '17:30', teamId: 'team_2' });
    expect(saved).not.toHaveProperty('theme');
    expect(onClose).toHaveBeenCalled();
  });

  it('needs a team before saving', async () => {
    const { onSave } = renderEditor(blank({ teamId: '' }));
    await act(async () => {
      fireEvent.click(screen.getByTestId('session-save'));
    });
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Choose the team the session is for.');
  });

  it('asks before throwing away changes; deletes an existing session after asking', async () => {
    const { onClose, onDelete } = renderEditor(blank(), false);
    fireEvent.click(screen.getByTestId('add-free'));
    fireEvent.click(screen.getByTestId('session-cancel'));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));

    fireEvent.click(screen.getByTestId('session-delete'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    });
    expect(onDelete).toHaveBeenCalledWith('ts_1');
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});

describe('SessionEditor: warm-up block and starter drills (part 5)', () => {
  /**
   * A6b: the warm-up plan is added as a block - a copy of its sections that
   * later edits of the plan do not change.
   * @critical
   */
  it('"Warm-up" adds a copy of the warm-up plan as a block', async () => {
    const { onSave } = renderEditor(blank());
    fireEvent.click(screen.getByTestId('add-warmup'));
    expect(blockTypes()).toEqual(['warmup']);
    expect(screen.getByTestId('warmup-sections')).toHaveTextContent('Kokoontuminen · Pallotyöskentely');
    expect(screen.getByTestId('session-total-minutes')).toHaveTextContent('15 / 60 min');

    await act(async () => {
      fireEvent.click(screen.getByTestId('session-save'));
    });
    const saved = onSave.mock.calls[0][0] as TrainingSession;
    expect(saved.blocks[0]).toMatchObject({
      type: 'warmup',
      phase: 'warmup',
      minutes: 15,
      sections: [
        { title: 'Kokoontuminen', content: 'Päivän ohjelma' },
        { title: 'Pallotyöskentely', content: '• Parit\n• Maalivahdit' },
      ],
    });
  });

  it('"Warm-up" waits for the plan to load', () => {
    const plan = mockWarmupPlan;
    mockWarmupPlan = undefined;
    try {
      renderEditor(blank());
      expect(screen.getByTestId('add-warmup')).toBeDisabled();
    } finally {
      mockWarmupPlan = plan;
    }
  });

  /** A6c: a starter drill can go straight into a session (the block keeps a copy). */
  it('the drill picker offers the MatchOps starter drills after your own', async () => {
    const { onSave } = renderEditor(blank());
    fireEvent.click(screen.getByTestId('add-drill'));
    const picker = screen.getByTestId('drill-picker');
    expect(within(picker).getAllByTestId('drill-picker-item')).toHaveLength(2);
    expect(within(picker).getByRole('heading', { name: 'MatchOps starter drills' })).toBeInTheDocument();
    fireEvent.change(within(picker).getByTestId('drill-picker-search'), { target: { value: 'traffic' } });
    expect(within(picker).queryAllByTestId('drill-picker-item')).toHaveLength(0);
    const starters = within(picker).getAllByTestId('drill-picker-starter');
    expect(starters).toHaveLength(1);
    expect(starters[0]).toHaveTextContent('Traffic lights');
    fireEvent.click(starters[0]);

    await act(async () => {
      fireEvent.click(screen.getByTestId('session-save'));
    });
    const saved = onSave.mock.calls[0][0] as TrainingSession;
    expect(saved.blocks[0]).toMatchObject({ type: 'activity', phase: 'warmup', drillId: 'starter_traffic_lights', title: 'Traffic lights', minutes: 8 });
    expect(saved.blocks[0].type === 'activity' && saved.blocks[0].diagram?.players.length).toBeGreaterThan(0);
  });
});

describe('SessionEditor: stations and groups', () => {
  /** @critical A3: 2-4 stations, rotation minutes, a drill per station, the rotation schedule. */
  it('sets the stations, the rotation and a station drill; shows the rotation schedule', async () => {
    const { onSave } = renderEditor(blank());
    fireEvent.click(screen.getByTestId('add-stations'));
    expect(screen.getAllByTestId('station')).toHaveLength(3);

    fireEvent.click(screen.getByTestId('station-count-4'));
    expect(screen.getAllByTestId('station')).toHaveLength(4);
    fireEvent.click(screen.getByTestId('rotation-minutes-less'));
    expect(screen.getByTestId('rotation-minutes')).toHaveValue(7);
    expect(screen.getByTestId('session-total-minutes')).toHaveTextContent('28 / 60 min');

    // Station A from the library, station B as free text, a coach at A.
    fireEvent.click(screen.getAllByTestId('station-pick-drill')[0]);
    fireEvent.click(screen.getAllByTestId('drill-picker-item')[0]);
    expect(screen.getAllByTestId('station')[0]).toHaveTextContent('Passing square');
    fireEvent.change(screen.getAllByTestId('station-title')[0], { target: { value: '1v1' } });
    // Coaches: none, one or more per station (owner 2026-12-04).
    const coachesA = within(screen.getAllByTestId('station-coaches')[0]);
    fireEvent.click(coachesA.getByRole('button', { name: 'Ville' }));
    fireEvent.click(coachesA.getByRole('button', { name: 'Sanna' }));
    expect(coachesA.getByRole('button', { name: 'Ville' })).toHaveAttribute('aria-pressed', 'true');
    expect(coachesA.getByRole('button', { name: 'Sanna' })).toHaveAttribute('aria-pressed', 'true');
    const coachesB = within(screen.getAllByTestId('station-coaches')[1]);
    fireEvent.click(coachesB.getByRole('button', { name: 'Sanna' }));
    fireEvent.click(coachesB.getByRole('button', { name: 'Sanna' }));
    expect(coachesB.getByRole('button', { name: 'Sanna' })).toHaveAttribute('aria-pressed', 'false');

    // Schedule: group 1 goes A -> B -> C -> D, group 2 starts at B.
    const table = screen.getByTestId('rotation-table');
    const rows = within(table).getAllByRole('row');
    expect(within(rows[0]).getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['Groups', '0–7′', '7–14′', '14–21′', '21–28′']);
    expect(within(rows[1]).getAllByRole('cell').map((c) => c.textContent)).toEqual(['A', 'B', 'C', 'D']);
    expect(within(rows[2]).getAllByRole('cell').map((c) => c.textContent)).toEqual(['B', 'C', 'D', 'A']);

    await act(async () => {
      fireEvent.click(screen.getByTestId('session-save'));
    });
    const block = onSave.mock.calls[0][0].blocks[0];
    expect(block).toMatchObject({ type: 'stations', rotationMinutes: 7, minutes: 28, groupCount: 4 });
    expect(block.stations[0]).toMatchObject({ label: 'A', drillId: 'drill_2', title: 'Passing square', coachIds: ['c1', 'c2'] });
    expect(block.stations[1]).toMatchObject({ label: 'B', drillId: null, title: '1v1', coachIds: [] });
  });

  /** @critical groups: auto-split, then select-and-place (tap a player, tap a group); absent players left out. */
  it('splits the attending players into groups and moves one by tapping', async () => {
    const { onSave } = renderEditor(blank({ attendance: [{ playerId: 'p2', status: 'absent' }] }));
    fireEvent.click(screen.getByTestId('add-stations'));
    fireEvent.click(screen.getByTestId('station-count-2'));
    // Not split yet: an even split of the five who are there.
    expect(within(screen.getByTestId('group-summary')).getAllByRole('listitem').map((g) => g.textContent)).toEqual([
      'Group 1 · 3Aino, Dani, Fia',
      'Group 2 · 2Cia, Eli',
    ]);

    fireEvent.click(screen.getByTestId('edit-groups'));
    const editor = screen.getByTestId('groups-editor');
    expect(within(editor).queryByText('Bea')).not.toBeInTheDocument();
    // Tap Aino, then group 2.
    fireEvent.click(within(editor).getByRole('button', { name: 'Aino' }));
    expect(within(editor).getByTestId('groups-hint')).toHaveTextContent('Tap a group for Aino.');
    fireEvent.click(within(editor).getByRole('button', { name: 'Move Aino to Group 2' }));
    const groups = within(editor).getAllByTestId('group');
    expect(within(groups[1]).getAllByTestId('group-player').map((p) => p.textContent)).toEqual(['Cia', 'Eli', 'Aino']);
    fireEvent.click(within(editor).getByTestId('groups-done'));
    expect(screen.queryByTestId('groups-editor')).not.toBeInTheDocument();
    expect(within(screen.getByTestId('group-summary')).getAllByRole('listitem')[1]).toHaveTextContent('Group 2 · 3');

    await act(async () => {
      fireEvent.click(screen.getByTestId('session-save'));
    });
    expect(onSave.mock.calls[0][0].blocks[0].groups).toEqual([['p4', 'p6'], ['p3', 'p5', 'p1']]);
  });

  it('"Split evenly" deals everyone again', () => {
    renderEditor(blank());
    fireEvent.click(screen.getByTestId('add-stations'));
    fireEvent.click(screen.getByTestId('edit-groups'));
    const editor = screen.getByTestId('groups-editor');
    fireEvent.click(within(editor).getByRole('button', { name: 'Aino' }));
    fireEvent.click(within(editor).getByRole('button', { name: 'Move Aino to Group 3' }));
    fireEvent.click(within(editor).getByTestId('groups-split'));
    expect(within(editor).getAllByTestId('group').map((g) => within(g).getAllByTestId('group-player').length)).toEqual([2, 2, 2]);
    expect(within(within(editor).getAllByTestId('group')[0]).getAllByTestId('group-player')[0]).toHaveTextContent('Aino');
  });
});

describe('TrainingHomePanel', () => {
  const t = mockT as unknown as TFunction;

  it('lists upcoming and past sessions of the selected team; a row opens its Practice Card, Edit the editor', async () => {
    const today = new Date();
    const iso = (days: number) => {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + days);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    mockSessions = [
      session({ id: 'up', date: iso(2), theme: 'Syötöt' }),
      session({ id: 'other', date: iso(3), teamId: 'team_2', theme: 'Other team' }),
      session({ id: 'old', date: iso(-7), theme: 'Laukaukset' }),
    ];
    render(<TrainingHomePanel t={t} teamScope="team_1" locale="fi" />);
    expect(screen.getAllByTestId('session-row').map((r) => r.textContent)).toEqual([expect.stringContaining('Syötöt')]);
    expect(screen.getByTestId('session-row')).toHaveTextContent('3 blocks · 49 min');
    fireEvent.click(screen.getByTestId('sessions-past'));
    expect(screen.getByTestId('session-row')).toHaveTextContent('Laukaukset');

    fireEvent.click(screen.getByTestId('session-row'));
    expect(await screen.findByTestId('practice-card')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('card-edit'));
    expect(await screen.findByTestId('session-editor')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Edit session' })).toBeInTheDocument();
    // The card stays underneath, hidden from assistive tech while the editor is on top.
    expect(screen.getByTestId('practice-card')).toHaveAttribute('aria-hidden', 'true');
  });

  it('shows the attendance summary (here of recorded) on a session row once attendance is taken', () => {
    const today = new Date();
    const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    mockSessions = [
      session({ id: 'taken', date: iso, theme: 'A', attendance: [
        { playerId: 'p1', status: 'present' },
        { playerId: 'p2', status: 'late' },
        { playerId: 'p3', status: 'absent' },
        { playerId: 'p4', status: 'excused' },
      ] }),
      session({ id: 'none', date: iso, startTime: '19:00', theme: 'B', attendance: [] }),
    ];
    render(<TrainingHomePanel t={t} teamScope="team_1" />);
    const chips = screen.getAllByTestId('session-attendance');
    expect(chips).toHaveLength(1);
    expect(chips[0]).toHaveTextContent('2/4');
    expect(chips[0]).toHaveAccessibleName('2 of 4 here');
  });

  it('empty: explains sessions; New session opens the editor for the selected team', async () => {
    render(<TrainingHomePanel t={t} teamScope="team_2" />);
    expect(screen.getByTestId('sessions-empty')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('training-new-session'));
    expect(await screen.findByTestId('session-editor')).toBeInTheDocument();
    expect(screen.getByTestId('session-team')).toHaveValue('team_2');
  });
});

describe('Training part 5 on Home', () => {
  const t = mockT as unknown as TFunction;
  const iso = (days: number) => {
    const today = new Date();
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + days);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const game = {
    id: 'game_1',
    opponent: 'FC Kotka',
    date: iso(3),
    time: '10:00',
    mapsUrl: null,
  } as unknown as React.ComponentProps<typeof TrainingWeekStrip>['nextGame'];

  it('the Training tab has a "Warm-up" row that opens the warm-up plan', () => {
    const onOpenWarmup = jest.fn();
    render(<TrainingHomePanel t={t} teamScope="team_1" locale="en" onOpenWarmup={onOpenWarmup} />);
    fireEvent.click(screen.getByTestId('training-warmup-row'));
    expect(onOpenWarmup).toHaveBeenCalledTimes(1);
  });

  /** A6: the Pelit tab shows the next training and the next game; each opens with one tap. @critical */
  it('"This week": the next training opens its Practice Card (with Edit), the next game opens the game', async () => {
    mockSessions = [
      session({ id: 'old', date: iso(-2), theme: 'Old' }),
      session({ id: 'next', date: iso(1), startTime: '17:30', theme: 'Syötöt' }),
      session({ id: 'later', date: iso(5), theme: 'Later' }),
    ];
    const onOpenGame = jest.fn();
    render(<TrainingWeekStrip t={t} locale="en" teamScope="all" nextGame={game} onOpenGame={onOpenGame} onOpenTrainingTab={jest.fn()} />);
    // "This week" or "Up next" depending on today's weekday (stripHeading is tested with fixed dates).
    expect(screen.getByRole('heading', { name: /^(This week|Up next)$/ })).toBeInTheDocument();
    const training = screen.getByTestId('week-next-training');
    expect(training).toHaveTextContent('Tomorrow 17:30');
    expect(training).toHaveTextContent('Syötöt');
    expect(screen.getByTestId('week-next-game')).toHaveTextContent('vs FC Kotka');

    fireEvent.click(screen.getByTestId('week-next-game'));
    expect(onOpenGame).toHaveBeenCalledWith('game_1');

    fireEvent.click(training);
    expect(await screen.findByTestId('practice-card')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Syötöt' })).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('card-edit'));
    expect(await screen.findByTestId('session-editor')).toBeInTheDocument();
  });

  /** Owner 2026-12-05: "This week" only when BOTH are in the current Monday-Sunday week, else "Up next". */
  it('the strip heading: "This week" when both are this week, else "Up next"', () => {
    // Wed 9 Dec 2026; that week runs Mon 7 - Sun 13 Dec.
    const today = '2026-12-09';
    expect(stripHeading(t, today, '2026-12-10', '2026-12-13')).toBe('This week');
    expect(stripHeading(t, today, '2026-12-09', '2026-12-07')).toBe('This week');
    expect(stripHeading(t, today, '2026-12-10', '2026-12-14')).toBe('Up next');
    expect(stripHeading(t, today, '2026-12-15', '2026-12-11')).toBe('Up next');
    expect(stripHeading(t, today, '2026-12-10', null)).toBe('Up next');
    expect(stripHeading(t, today, null, null)).toBe('Up next');
  });

  it('"This week" with nothing planned: the training tile opens the Training tab; no game says so', () => {
    const onOpenTrainingTab = jest.fn();
    render(<TrainingWeekStrip t={t} locale="en" nextGame={null} onOpenTrainingTab={onOpenTrainingTab} />);
    expect(screen.getByTestId('week-no-game')).toHaveTextContent('No game booked');
    fireEvent.click(screen.getByTestId('week-no-training'));
    expect(onOpenTrainingTab).toHaveBeenCalledTimes(1);
  });

  it('"This week" follows the Home team choice', () => {
    mockSessions = [session({ id: 'a', date: iso(1), theme: 'Team one' }), session({ id: 'b', date: iso(2), teamId: 'team_2', theme: 'Team two' })];
    render(<TrainingWeekStrip t={t} locale="en" teamScope="team_2" nextGame={null} />);
    expect(screen.getByTestId('week-next-training')).toHaveTextContent('Team two');
  });

  /** A6, basic layout: the next training on Home opens its Practice Card - no editing (light version). @critical */
  it('basic Home: the next training opens its Practice Card without Edit', async () => {
    mockSessions = [session({ id: 'next', date: iso(0), startTime: '', theme: 'Syötöt' })];
    render(<NextTrainingCard t={t} locale="en" />);
    const row = screen.getByTestId('basic-next-training');
    expect(row).toHaveTextContent('Next training');
    expect(row).toHaveTextContent('Today · Syötöt');
    fireEvent.click(row);
    expect(await screen.findByTestId('practice-card')).toBeInTheDocument();
    expect(screen.queryByTestId('card-edit')).not.toBeInTheDocument();
    // Attendance is part of the light version.
    expect(screen.getByTestId('practice-card')).toHaveTextContent(/attendance/i);
  });

  it('basic Home shows nothing when no training is planned', () => {
    mockSessions = [session({ id: 'old', date: iso(-1) })];
    const { container } = render(<NextTrainingCard t={t} locale="en" />);
    expect(container).toBeEmptyDOMElement();
  });
});

/**
 * Treenit iteration 1 PR 1 (owner 2026-12-06, plan section 13 #1, #4-#6).
 */
describe('Iteration 1: chips, defaults and the slim Home row', () => {
  const t = mockT as unknown as TFunction;
  const iso = (days: number) => {
    const today = new Date();
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + days);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const placeChips = () => screen.getAllByTestId('session-place-chip').map((c) => c.textContent);

  /** #4: the place is one tap - earlier sessions' places and the venue book as chips. @critical */
  it('place chips: earlier places first, then the venue book; a tap sets it, a second tap clears it', async () => {
    mockSessions = [session({ id: 'old', date: iso(-7), location: 'Halli' })];
    const { onSave } = renderEditor(blank({ location: undefined }));
    expect(placeChips()).toEqual(['Halli', 'Kimpinen']);
    const kimpinen = screen.getAllByTestId('session-place-chip')[1];
    fireEvent.click(kimpinen);
    expect(kimpinen).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(kimpinen);
    expect(kimpinen).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getAllByTestId('session-place-chip')[0]);
    await act(async () => {
      fireEvent.click(screen.getByTestId('session-save'));
    });
    expect(onSave.mock.calls[0][0]).toMatchObject({ location: 'Halli' });
  });

  it('a stored place that is not a chip opens in the text field; the session itself is not a chip source', () => {
    mockSessions = [session({ id: 'ts_1', location: 'Koulun kenttä' })];
    renderEditor(blank({ location: 'Koulun kenttä' }), false);
    expect(placeChips()).toEqual(['Kimpinen']);
    expect(screen.getByTestId('session-place')).toHaveValue('Koulun kenttä');
    expect(screen.getByTestId('session-place-new')).toHaveAttribute('aria-pressed', 'true');
  });

  /** #5: theme chips - used themes (most used first), then the focus tags; typing still works. */
  it('theme chips: used themes first, then the focus tags; a tap sets the theme, typing still works', async () => {
    mockSessions = [
      session({ id: 'a', date: iso(-7), theme: 'Pienpelit' }),
      session({ id: 'b', date: iso(-5), theme: 'Pienpelit' }),
      session({ id: 'c', date: iso(-3), theme: 'Rohkeus' }),
    ];
    const { onSave } = renderEditor(blank());
    const chips = screen.getAllByTestId('session-theme-chip').map((c) => c.textContent);
    // The mocked t returns the focus tag id as its label.
    expect(chips.slice(0, 4)).toEqual(['Pienpelit', 'Rohkeus', 'warmup', 'passing']);
    fireEvent.click(screen.getAllByTestId('session-theme-chip')[1]);
    expect(screen.getByTestId('session-theme')).toHaveValue('Rohkeus');
    fireEvent.change(screen.getByTestId('session-theme'), { target: { value: 'Rohkeus ja 1v1' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('session-save'));
    });
    expect(onSave.mock.calls[0][0]).toMatchObject({ theme: 'Rohkeus ja 1v1' });
  });

  /** Owner 2026-12-06: the 8 most used theme chips, "Show all" for the rest; a selected theme further down stays visible. */
  it('theme chips: 8 shown, "Show all" expands and "Show fewer" collapses; a selected later theme stays visible', () => {
    mockSessions = [session({ id: 'a', date: iso(-7), theme: 'Rohkeus' })];
    // 1 own theme + 10 focus tags = 11 options.
    renderEditor(blank({ theme: 'physical' }));
    const shown = () => screen.getAllByTestId('session-theme-chip').map((c) => c.textContent);
    // The first 8 + the selected 'physical' (11th).
    expect(shown()).toEqual(['Rohkeus', 'warmup', 'passing', 'dribbling', 'shooting', 'defending', 'attacking', 'transitions', 'physical']);
    expect(screen.getByRole('button', { name: 'physical', pressed: true })).toBeInTheDocument();
    const more = screen.getByTestId('session-theme-more');
    expect(more).toHaveTextContent('Show all');
    expect(more).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(more);
    expect(shown()).toHaveLength(11);
    expect(more).toHaveTextContent('Show fewer');
    fireEvent.click(more);
    expect(shown()).toHaveLength(9);
    // Clearing the selection drops it back behind "Show all".
    fireEvent.click(screen.getByRole('button', { name: 'physical', pressed: true }));
    expect(shown()).toHaveLength(8);
  });

  it('a coach with no themes yet sees 8 of the 10 focus tags and "Show all"', () => {
    mockSessions = [];
    renderEditor(blank());
    expect(screen.getAllByTestId('session-theme-chip')).toHaveLength(8);
    expect(screen.getByTestId('session-theme-more')).toBeInTheDocument();
  });

  /** #6: "New session" starts from the previous practice. @critical */
  it('New session copies the start time, length and place of the previous practice', async () => {
    mockSessions = [session({ id: 'prev', date: iso(-7), startTime: '18:00', durationMinutes: 90, location: 'Halli', theme: 'Syötöt' })];
    render(<TrainingHomePanel t={t} teamScope="team_1" />);
    fireEvent.click(screen.getByTestId('training-new-session'));
    expect(await screen.findByTestId('session-editor')).toBeInTheDocument();
    expect(screen.getByTestId('session-time')).toHaveValue('18:00');
    // One practice a week ago on this weekday: the rhythm is this weekday, today is free.
    expect(screen.getByTestId('session-date')).toHaveValue(iso(0));
    expect(screen.getByTestId('session-total-minutes')).toHaveTextContent('0 / 90 min');
    expect(screen.getByRole('button', { name: 'Halli', pressed: true })).toBeInTheDocument();
    expect(screen.getByTestId('session-theme')).toHaveValue('');
  });

  /** #1: with the next game on the big card, the strip is one slim training row (no game tile). @critical */
  it('slim row: the next training opens its Practice Card; no game tile', async () => {
    mockSessions = [session({ id: 'next', date: iso(1), startTime: '18:00', theme: 'Syötöt' })];
    render(<TrainingWeekStrip t={t} locale="en" teamScope="all" nextGame={null} gameOnCard />);
    const row = screen.getByTestId('week-training-row');
    expect(row).toHaveTextContent('Tomorrow 18:00 · Syötöt');
    expect(row).toHaveAccessibleName('Next training: Tomorrow 18:00 · Syötöt');
    expect(screen.queryByTestId('week-next-game')).not.toBeInTheDocument();
    expect(screen.queryByTestId('week-no-game')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
    fireEvent.click(row);
    expect(await screen.findByTestId('practice-card')).toBeInTheDocument();
  });

  it('slim row with nothing planned: "Plan a training" opens a new session with the defaults', async () => {
    mockSessions = [session({ id: 'old', date: iso(-7), startTime: '17:30', location: 'Halli' })];
    render(<TrainingWeekStrip t={t} locale="en" teamScope="all" nextGame={null} gameOnCard />);
    const row = screen.getByTestId('week-training-row');
    expect(row).toHaveTextContent('Plan a training');
    fireEvent.click(row);
    expect(await screen.findByTestId('session-editor')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'New session' })).toBeInTheDocument();
    expect(screen.getByTestId('session-time')).toHaveValue('17:30');
    expect(screen.queryByTestId('session-delete')).not.toBeInTheDocument();
  });

  it('slimWhen: today / tomorrow, the weekday within six days, else weekday and date', () => {
    const today = '2026-12-09'; // Wednesday
    expect(slimWhen(t, { date: today, startTime: '18:00' }, today, 'en')).toBe('Today 18:00');
    expect(slimWhen(t, { date: '2026-12-10', startTime: '' }, today, 'en')).toBe('Tomorrow');
    expect(slimWhen(t, { date: '2026-12-15', startTime: '18:00' }, today, 'fi')).toBe('ti 18:00');
    expect(slimWhen(t, { date: '2026-12-16', startTime: '18:00' }, today, 'fi')).toMatch(/^ke 16\.12\.? 18:00$/);
  });
});
