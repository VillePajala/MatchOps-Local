import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { drill } from '../../../tests/fixtures/training';
import DrillLibrary from '../DrillLibrary';
import DrillDiagramEditor from '../DrillDiagramEditor';
import type { Drill, DrillDiagram } from '../types';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string | Record<string, unknown>, options?: Record<string, unknown>) => {
      const text = typeof fallback === 'string' ? fallback : key;
      const vars = typeof fallback === 'object' ? fallback : options;
      if (!vars) return text;
      return text.replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String(vars[name] ?? ''));
    },
  }),
}));

const mockShowToast = jest.fn();
jest.mock('@/contexts/ToastProvider', () => ({ useToast: () => ({ showToast: mockShowToast }) }));

/** An in-memory useDrills: the real hook is tested on its own (useDrills.test.tsx). */
let mockInitial: Drill[] = [];
const mockSave = jest.fn();
const mockRemove = jest.fn();
jest.mock('../useDrills', () => {
  const ReactActual = jest.requireActual<typeof import('react')>('react');
  return {
    useDrills: () => {
      const [drills, setDrills] = ReactActual.useState<Drill[]>(mockInitial);
      return {
        drills,
        isLoading: false,
        isError: false,
        save: async (d: Drill) => {
          const result = mockSave(d);
          if (result === null) return null;
          setDrills((list) => [d, ...list.filter((x) => x.id !== d.id)]);
          return d;
        },
        remove: async (id: string) => {
          mockRemove(id);
          setDrills((list) => list.filter((x) => x.id !== id));
          return true;
        },
      };
    },
  };
});

/** The board's SVG reports a 340 x 250 px rect (a half pitch at 340 px). */
const boardSvg = () => screen.getByTestId('drill-diagram-board').querySelector('svg') as SVGSVGElement;
const tapBoard = (x: number, y: number) => {
  const svg = boardSvg();
  svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 340, height: 250, right: 340, bottom: 250, x: 0, y: 0, toJSON: () => ({}) });
  fireEvent.click(svg, { clientX: x, clientY: y });
};

beforeEach(() => {
  mockInitial = [];
  mockSave.mockReset().mockReturnValue(undefined);
  mockRemove.mockReset();
  mockShowToast.mockReset();
});

describe('DrillDiagramEditor', () => {
  /** @critical select-and-place: a tool, then taps on the board (never drag). */
  it('places items with taps, draws an arrow with two taps, undoes and clears', () => {
    const onChange = jest.fn();
    render(<DrillDiagramEditor value={null} onChange={onChange} />);
    expect(screen.getByTestId('diagram-tool-playerA')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('diagram-undo')).toBeDisabled();

    tapBoard(50, 200);
    tapBoard(100, 200);
    fireEvent.click(screen.getByTestId('diagram-tool-playerB'));
    tapBoard(150, 50);
    fireEvent.click(screen.getByTestId('diagram-tool-cone'));
    tapBoard(20, 20);
    expect(screen.getAllByTestId('diagram-player').map((p) => p.getAttribute('data-side'))).toEqual(['A', 'A', 'B']);
    expect(screen.getAllByTestId('diagram-object')).toHaveLength(1);

    fireEvent.click(screen.getByTestId('diagram-tool-pass'));
    expect(screen.getByTestId('drill-diagram-hint')).toHaveTextContent('Tap where the arrow starts.');
    tapBoard(50, 200);
    expect(screen.getByTestId('diagram-arrow-start')).toBeInTheDocument();
    expect(screen.getByTestId('drill-diagram-hint')).toHaveTextContent('Tap where the arrow ends.');
    tapBoard(150, 50);
    expect(screen.getAllByTestId('diagram-arrow')).toHaveLength(1);

    const last = onChange.mock.calls[onChange.mock.calls.length - 1][0] as DrillDiagram;
    expect(last.players).toHaveLength(3);
    expect(last.arrows[0]).toMatchObject({ kind: 'pass', from: [10, 80] });

    fireEvent.click(screen.getByTestId('diagram-undo'));
    expect(screen.queryAllByTestId('diagram-arrow')).toHaveLength(0);
    fireEvent.click(screen.getByTestId('diagram-clear'));
    expect(screen.queryAllByTestId('diagram-player')).toHaveLength(0);
    // An empty board is stored as "no picture".
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it('select a placed item, then delete it', () => {
    render(<DrillDiagramEditor value={drill().diagram} onChange={jest.fn()} />);
    fireEvent.click(screen.getByTestId('diagram-tool-select'));
    expect(screen.queryByTestId('diagram-delete')).not.toBeInTheDocument();
    // Player a1 sits at (10, 10) of 68 x 100: (50, 25) px on the 340 x 250 rect the board reports.
    tapBoard(50, 25);
    expect(screen.getByTestId('diagram-selected')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('diagram-delete'));
    expect(screen.getAllByTestId('diagram-player')).toHaveLength(1);
  });

  it('keyboard: Enter on the board places at its centre', () => {
    render(<DrillDiagramEditor value={null} onChange={jest.fn()} />);
    fireEvent.keyDown(screen.getByRole('application'), { key: 'Enter' });
    expect(screen.getAllByTestId('diagram-player')).toHaveLength(1);
    expect(screen.getByRole('application')).toHaveAccessibleName('Drill diagram: 1 players, 0 cones, 0 goals, 0 balls, 0 arrows');
  });

  it('area switch redraws the board', () => {
    render(<DrillDiagramEditor value={null} onChange={jest.fn()} />);
    expect(screen.getByTestId('drill-diagram-board')).toHaveAttribute('data-area', 'half');
    fireEvent.click(screen.getByRole('button', { name: 'Full pitch' }));
    expect(screen.getByTestId('drill-diagram-board')).toHaveAttribute('data-area', 'full');
  });
});

describe('DrillLibrary', () => {
  it('empty state leads to creating the first drill; Save needs a name', async () => {
    render(<DrillLibrary isOpen onClose={jest.fn()} />);
    const empty = screen.getByTestId('drill-empty');
    expect(within(empty).getByRole('heading', { name: 'No drills yet' })).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('drill-new-first'));
    expect(screen.getByRole('heading', { name: 'New drill' })).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-save'));
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Give the drill a name.');
    expect(mockSave).not.toHaveBeenCalled();
  });

  /** @critical create a drill with a picture and see it in the library */
  it('creates a drill with details and a diagram', async () => {
    render(<DrillLibrary isOpen onClose={jest.fn()} />);
    fireEvent.click(screen.getByTestId('drill-new-first'));
    fireEvent.change(screen.getByTestId('drill-name'), { target: { value: '  Kolmiosyötöt ' } });
    fireEvent.change(screen.getByTestId('drill-category'), { target: { value: 'rondo' } });
    fireEvent.click(screen.getByRole('button', { name: 'More minutes' }));
    fireEvent.change(screen.getByTestId('drill-points'), { target: { value: 'Katse ylös\n\nAvaa vartalo' } });
    fireEvent.click(screen.getByTestId('drill-equipment-add'));
    fireEvent.change(screen.getByRole('textbox', { name: 'Equipment 1' }), { target: { value: 'kartiot' } });
    tapBoard(100, 100);
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-save'));
    });

    expect(mockSave).toHaveBeenCalledTimes(1);
    const saved = mockSave.mock.calls[0][0] as Drill;
    expect(saved).toMatchObject({
      name: 'Kolmiosyötöt',
      category: 'rondo',
      durationMinutes: 15,
      coachingPoints: ['Katse ylös', 'Avaa vartalo'],
      equipment: [{ type: 'kartiot', quantity: 1 }],
      source: 'own',
    });
    expect(saved.diagram?.players).toHaveLength(1);
    await waitFor(() => expect(screen.queryByTestId('drill-editor')).not.toBeInTheDocument());
    expect(screen.getAllByTestId('drill-card')).toHaveLength(1);
    expect(screen.getByText('Kolmiosyötöt')).toBeInTheDocument();
  });

  /** Owner 2026-12-04: player count min-max and focus tags (fixed list + own). */
  it('sets a player count and focus tags; the library filters by them', async () => {
    mockInitial = [drill({ id: 'other', name: 'Pujottelu', category: 'technical', playersMin: 1, playersMax: 2 })];
    render(<DrillLibrary isOpen onClose={jest.fn()} />);
    fireEvent.click(screen.getByTestId('drill-new'));
    fireEvent.change(screen.getByTestId('drill-name'), { target: { value: 'Kolmiot' } });
    // Reversed ends are put in order on save.
    fireEvent.change(screen.getByTestId('drill-players-min'), { target: { value: '8' } });
    fireEvent.change(screen.getByTestId('drill-players-max'), { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Passing' }));
    expect(screen.getByRole('button', { name: 'Passing' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.change(screen.getByTestId('drill-own-tag-input'), { target: { value: ' Kolmio ' } });
    fireEvent.click(screen.getByTestId('drill-own-tag-add'));
    fireEvent.change(screen.getByTestId('drill-own-tag-input'), { target: { value: 'kolmio' } });
    fireEvent.keyDown(screen.getByTestId('drill-own-tag-input'), { key: 'Enter' });
    expect(screen.getAllByTestId('drill-own-tag')).toHaveLength(1);
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-save'));
    });
    expect(mockSave.mock.calls[0][0]).toMatchObject({ playersMin: 4, playersMax: 8, focusTags: ['passing', 'Kolmio'] });
    await waitFor(() => expect(screen.queryByTestId('drill-editor')).not.toBeInTheDocument());
    expect(screen.getByText(/4\u20138 pl\./)).toBeInTheDocument();

    // Tag chips: the fixed one translated, the own one as typed.
    fireEvent.click(screen.getByRole('button', { name: 'Kolmio' }));
    expect(screen.getAllByTestId('drill-card')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Kolmio' }));
    fireEvent.change(screen.getByTestId('drill-players-filter'), { target: { value: '2' } });
    expect(screen.getAllByTestId('drill-card')).toHaveLength(1);
    expect(screen.getByText('Pujottelu')).toBeInTheDocument();
  });

  it('emptying the player count on edit removes it', async () => {
    mockInitial = [drill({ playersMin: 4, playersMax: 8, focusTags: ['passing'] })];
    render(<DrillLibrary isOpen onClose={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit: Rondo 4v1' }));
    fireEvent.change(screen.getByTestId('drill-players-max'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Passing' }));
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-save'));
    });
    const saved = mockSave.mock.calls[0][0] as Drill;
    expect(saved.playersMin).toBe(4);
    expect(saved).not.toHaveProperty('playersMax');
    expect(saved).not.toHaveProperty('focusTags');
  });

  it('a failed save keeps the editor open and says so', async () => {
    mockSave.mockReturnValue(null);
    render(<DrillLibrary isOpen onClose={jest.fn()} />);
    fireEvent.click(screen.getByTestId('drill-new-first'));
    fireEvent.change(screen.getByTestId('drill-name'), { target: { value: 'X' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-save'));
    });
    expect(screen.getByTestId('drill-editor')).toBeInTheDocument();
    expect(mockShowToast).toHaveBeenCalledWith('Could not save the drill. Try again.', 'error');
  });

  it('cancel with changes asks before discarding', async () => {
    mockInitial = [drill()];
    render(<DrillLibrary isOpen onClose={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit: Rondo 4v1' }));
    fireEvent.change(screen.getByTestId('drill-name'), { target: { value: 'Rondo 5v2' } });
    fireEvent.click(screen.getByTestId('drill-editor-cancel'));
    expect(screen.getByRole('heading', { name: 'Discard changes?' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByTestId('drill-name')).toHaveValue('Rondo 5v2');
    fireEvent.click(screen.getByTestId('drill-editor-cancel'));
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(screen.queryByTestId('drill-editor')).not.toBeInTheDocument();
    expect(mockSave).not.toHaveBeenCalled();
  });

  it('search and type filter', () => {
    mockInitial = [drill({ id: 'a', name: 'Rondo 4v1', category: 'rondo' }), drill({ id: 'b', name: 'Pujottelu', category: 'technical', description: 'Kuljetus kartioiden läpi' })];
    render(<DrillLibrary isOpen onClose={jest.fn()} />);
    expect(screen.getAllByTestId('drill-card')).toHaveLength(2);
    fireEvent.change(screen.getByTestId('drill-search'), { target: { value: 'kartioiden' } });
    expect(screen.getAllByTestId('drill-card')).toHaveLength(1);
    fireEvent.change(screen.getByTestId('drill-search'), { target: { value: 'zzz' } });
    expect(screen.getByTestId('drill-no-results')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    fireEvent.click(screen.getByRole('button', { name: 'Rondo' }));
    expect(screen.getAllByTestId('drill-card')).toHaveLength(1);
    expect(screen.getByText('Rondo 4v1')).toBeInTheDocument();
  });

  it('favourite, duplicate and delete (asks first)', async () => {
    mockInitial = [drill()];
    render(<DrillLibrary isOpen onClose={jest.fn()} />);

    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-card-favorite'));
    });
    expect(mockSave).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'drill_1', isFavorite: true }));

    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-card-duplicate'));
    });
    expect(screen.getAllByTestId('drill-card')).toHaveLength(2);
    expect(screen.getByText('Rondo 4v1 (copy)')).toBeInTheDocument();
    expect(mockShowToast).toHaveBeenCalledWith('Copy made.', 'success');

    fireEvent.click(screen.getByRole('button', { name: 'Delete: Rondo 4v1 (copy)' }));
    expect(screen.getByRole('heading', { name: 'Delete drill?' })).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    });
    expect(mockRemove).toHaveBeenCalledTimes(1);
    expect(mockRemove.mock.calls[0][0]).not.toBe('drill_1');
    expect(screen.getAllByTestId('drill-card')).toHaveLength(1);
  });
});
