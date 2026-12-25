import React from 'react';
import { render, screen, fireEvent, act, within } from '@testing-library/react';
import { conceptFormatKey, filterConcepts, formatForTeam, formatKeysIn, formatLabel, formatsIn, groupByPhase, knownPhase, matchesQuery, phasesIn } from '../library';
import PlaybookLibrary from '../PlaybookLibrary';
import type { Concept } from '../types';
import type { Playbook, PlaybooksStatus } from '../usePlaybooks';

// Phase names come from the locale by key (the fallback is the concept's own text).
const mockPhaseNames: Record<string, string> = {
  'playbook.library.phase.basics': 'Basics',
  'playbook.library.phase.attacking': 'Attacking',
  'playbook.library.phase.defending': 'Defending',
  'playbook.library.phase.transitionMinus': 'Transition: ball lost',
};
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string, options?: Record<string, unknown>) => {
      const text = mockPhaseNames[key] || fallback || key;
      if (!options) return text;
      return text.replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String(options[name] ?? ''));
    },
  }),
}));

// The presentation view is tested on its own; here it only has to open and close.
jest.mock('../PlaybookPresentation', () => ({
  __esModule: true,
  default: ({ concept, onClose, initialFocus }: { concept: Concept; onClose: () => void; initialFocus?: boolean }) => (
    <div data-testid="presentation">
      <span>{`showing ${concept.id}`}</span>
      <span data-testid="initial-focus">{String(initialFocus)}</span>
      <button onClick={onClose}>close-presentation</button>
    </div>
  ),
}));

let mockPlaybooks: Playbook[] = [];
let mockStatus: PlaybooksStatus = 'ready';
jest.mock('../usePlaybooks', () => ({
  usePlaybooks: () => ({ playbooks: mockPlaybooks, status: mockStatus, refresh: jest.fn() }),
}));

/** SYNTHETIC concepts. */
const c = (id: string, phase: string, format: Concept['format'] = '8v8', extra: Partial<Concept> = {}): Concept => ({
  id,
  title: `Title ${id}`,
  phase,
  format,
  version: 1,
  players: [
    { id: 'p', side: 'us', start: [30, 60] },
    { id: 'o', side: 'opp', start: [30, 40] },
  ],
  steps: [
    { title: 'First', text: 'Plain text', ball: 'p' },
    { title: 'Second', text: 'More' },
  ],
  ...extra,
});

const BOOK: Concept[] = [
  c('d1', 'Puolustaminen'),
  c('a1', 'Hyökkääminen', '8v8', { steps: [{ title: 'Kolmio', text: 'Pallo kiertää kolmiossa' }], question: 'Miksi?' }),
  c('t1', 'Tilanteenvaihto -'),
  c('b1', 'Perusteet'),
  c('s5', 'Hyökkääminen', '5v5'),
  c('x1', 'Oma vaihe'),
];

describe('library helpers', () => {
  it('formats in fixed order, only those present', () => {
    expect(formatsIn(BOOK)).toEqual(['5v5', '8v8']);
  });

  it('phases: known ones in library order (any dash), unknown after them', () => {
    expect(phasesIn(BOOK)).toEqual(['Perusteet', 'Hyökkääminen', 'Puolustaminen', 'Tilanteenvaihto -', 'Oma vaihe']);
    expect(knownPhase('tilanteenvaihto − ')).toBe('transitionMinus');
    expect(knownPhase('Tilanteenvaihto +')).toBe('transitionPlus');
    expect(knownPhase('Oma vaihe')).toBeUndefined();
  });

  it('search: words anywhere in title, steps or question; case and accents ignored', () => {
    expect(matchesQuery(BOOK[1], 'KOLMIO kiertaa')).toBe(true);
    expect(matchesQuery(BOOK[1], 'miksi')).toBe(true);
    expect(matchesQuery(BOOK[1], 'kolmio prässi')).toBe(false);
    expect(matchesQuery(BOOK[1], '   ')).toBe(true);
  });

  it('filters by format, phase and query together; groups by phase', () => {
    expect(filterConcepts(BOOK, { format: '8v8', phase: 'Hyökkääminen' }).map((x) => x.id)).toEqual(['a1']);
    expect(filterConcepts(BOOK, { phase: 'Tilanteenvaihto −' }).map((x) => x.id)).toEqual(['t1']);
    expect(filterConcepts(BOOK, { query: 'title s5' }).map((x) => x.id)).toEqual(['s5']);
    expect(groupByPhase(filterConcepts(BOOK, { format: '8v8' })).map((g) => [g.phase, g.concepts.map((x) => x.id)])).toEqual([
      ['Perusteet', ['b1']],
      ['Hyökkääminen', ['a1']],
      ['Puolustaminen', ['d1']],
      ['Tilanteenvaihto -', ['t1']],
      ['Oma vaihe', ['x1']],
    ]);
  });
});

it('a futsal concept is labelled Futsal, not by its 5v5 format', () => {
  expect(formatLabel({ format: '5v5', sport: 'futsal' })).toBe('Futsal');
  expect(formatLabel({ format: '5v5' })).toBe('5v5');
  expect(conceptFormatKey({ format: '5v5', sport: 'futsal' })).toBe('futsal');
  expect(formatKeysIn([{ format: '5v5', sport: 'futsal' }, { format: '8v8' }, { format: '5v5' }])).toEqual(['5v5', '8v8', 'futsal']);
});

/** Opens "Suodata" and picks a format chip ('5v5' … 'futsal', 'all'), then "Näytä N". */
const pickFormat = (key: string) => {
  act(() => {
    fireEvent.click(screen.getByTestId('playbook-format-open'));
  });
  act(() => {
    fireEvent.click(screen.getByTestId(`playbook-format-${key}`));
  });
  act(() => {
    fireEvent.click(screen.getByTestId('playbook-format-done'));
  });
};
/** The club collection on the collection row (the library opens on ours). */
const openClub = () => {
  act(() => {
    fireEvent.click(screen.getByRole('button', { name: 'Club book' }));
  });
};
const sectionTitles = () => screen.queryAllByRole('heading', { level: 3 }).map((h) => h.childNodes[0].textContent);

describe('PlaybookLibrary', () => {
  const cardTitles = () => screen.queryAllByTestId('playbook-card').map((el) => within(el).getByText(/^Title /).textContent);

  beforeEach(() => {
    mockStatus = 'ready';
    mockPlaybooks = [
      { id: 'club', name: 'Club book', builtIn: false, concepts: BOOK },
      { id: 'matchops-examples', name: 'x', builtIn: true, concepts: [c('demo', 'Hyökkääminen')] },
    ];
  });

  it('renders nothing when closed', () => {
    const { container } = render(<PlaybookLibrary isOpen={false} onClose={jest.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('no team: every format, opened on ours; a club collection in format sections; one format groups by phase, with step counts', () => {
    render(<PlaybookLibrary isOpen onClose={jest.fn()} />);
    expect(screen.getByTestId('playbook-playbook-name')).toHaveTextContent('MatchOps: all basics');
    openClub();
    expect(screen.getByTestId('playbook-playbook-name')).toHaveTextContent('Club book');
    // "Kaikki": the filter is not on, and a collection with two formats shows them as sections.
    expect(screen.getByTestId('playbook-format-open')).not.toHaveAttribute('data-on');
    // The button names the format (no badge): "All" now, the format once one is picked.
    expect(screen.getByTestId('playbook-format-label')).toHaveTextContent('All');
    expect(screen.getByTestId('playbook-format-open')).toHaveAccessibleName('Filter, format: All');
    expect(sectionTitles()).toEqual(['5v5', '8v8']);
    expect(cardTitles()).toEqual(['Title s5', 'Title d1', 'Title a1', 'Title t1', 'Title b1', 'Title x1']);
    pickFormat('8v8');
    expect(screen.getByTestId('playbook-format-open')).toHaveAttribute('data-on', 'true');
    expect(screen.getByTestId('playbook-format-label')).toHaveTextContent('8v8');
    expect(screen.getByTestId('playbook-format-open')).toHaveAccessibleName('Filter, format: 8v8');
    // Several formats, narrowed to one: the header says so.
    expect(screen.getByTestId('playbook-playbook-name')).toHaveTextContent('Club book · 8v8');
    // The drill library's section titles: the phase, then its count.
    expect(sectionTitles()).toEqual([
      'Basics',
      'Attacking',
      'Defending',
      'Transition: ball lost',
      'Oma vaihe',
    ]);
    expect(cardTitles()).toEqual(['Title b1', 'Title a1', 'Title d1', 'Title t1', 'Title x1']);
    const a1 = screen.getAllByTestId('playbook-card')[1];
    expect(a1).toHaveTextContent('1 steps · Think about it');
    // The drill card's frame, drawn by the drill board.
    expect(within(a1).getByTestId('drill-frame')).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 3 })[0]).toHaveTextContent('Basics1');
  });

  it('phase chips and search filter; "Clear search" in the empty state clears them', () => {
    render(<PlaybookLibrary isOpen onClose={jest.fn()} />);
    openClub();
    pickFormat('8v8');
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Defending' }));
    });
    expect(cardTitles()).toEqual(['Title d1']);
    expect(screen.queryAllByRole('heading', { level: 3 })).toHaveLength(0);

    act(() => {
      fireEvent.click(screen.getByTestId('playbook-search-open'));
    });
    act(() => {
      fireEvent.change(screen.getByTestId('playbook-search'), { target: { value: 'kolmio' } });
    });
    expect(screen.getByTestId('playbook-empty')).toBeInTheDocument();
    act(() => {
      fireEvent.click(within(screen.getByTestId('playbook-empty')).getByRole('button', { name: 'Clear search' }));
    });
    expect(cardTitles()).toHaveLength(5);
  });

  it('the magnifier opens the search in the row; its x clears it and brings the phase chips back', () => {
    render(<PlaybookLibrary isOpen onClose={jest.fn()} />);
    openClub();
    pickFormat('8v8');
    expect(screen.queryByTestId('playbook-search')).toBeNull();
    act(() => {
      fireEvent.click(screen.getByTestId('playbook-search-open'));
    });
    act(() => {
      fireEvent.change(screen.getByTestId('playbook-search'), { target: { value: 'kolmio' } });
    });
    expect(screen.queryByRole('button', { name: 'Defending' })).toBeNull();
    act(() => {
      fireEvent.click(screen.getByTestId('playbook-search-close'));
    });
    expect(screen.queryByTestId('playbook-search')).toBeNull();
    expect(screen.getByRole('button', { name: 'Defending' })).toBeInTheDocument();
    expect(cardTitles()).toHaveLength(5);
  });

  it('a card opens the presentation; closing it returns with the filters kept', () => {
    render(<PlaybookLibrary isOpen onClose={jest.fn()} />);
    openClub();
    pickFormat('8v8');
    act(() => {
      fireEvent.click(screen.getByTestId('playbook-search-open'));
    });
    act(() => {
      fireEvent.change(screen.getByTestId('playbook-search'), { target: { value: 'kolmio' } });
    });
    act(() => {
      fireEvent.click(screen.getAllByTestId('playbook-card')[0]);
    });
    expect(screen.getByText('showing a1')).toBeInTheDocument();
    // The library opens a concept in the coach view (option A): no initialFocus.
    expect(screen.getByTestId('initial-focus')).toHaveTextContent('undefined');
    act(() => {
      fireEvent.click(screen.getByText('close-presentation'));
    });
    expect(screen.queryByTestId('presentation')).not.toBeInTheDocument();
    expect(screen.getByTestId('playbook-search')).toHaveValue('kolmio');
    expect(screen.getByTestId('playbook-format-open')).toHaveAttribute('data-on', 'true');
    expect(cardTitles()).toEqual(['Title a1']);
  });

  it('switches collections; ours is named by the app', () => {
    render(<PlaybookLibrary isOpen onClose={jest.fn()} />);
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'MatchOps' }));
    });
    expect(screen.getByTestId('playbook-playbook-name')).toHaveTextContent('MatchOps: all basics');
    expect(cardTitles()).toEqual(['Title demo']);
    // One phase only: no phase chips.
    expect(screen.queryByRole('button', { name: 'All' })).not.toBeInTheDocument();
  });

  it('offline and loading states', () => {
    mockStatus = 'offline';
    const { rerender } = render(<PlaybookLibrary isOpen onClose={jest.fn()} />);
    expect(screen.getByTestId('playbook-offline')).toBeInTheDocument();
    mockStatus = 'loading';
    mockPlaybooks = [mockPlaybooks[1]];
    rerender(<PlaybookLibrary isOpen onClose={jest.fn()} />);
    expect(screen.getByTestId('playbook-loading')).toBeInTheDocument();
    expect(cardTitles()).toEqual(['Title demo']);
  });

  it('closes with the back button and Escape (not while a concept is open)', () => {
    const onClose = jest.fn();
    render(<PlaybookLibrary isOpen onClose={onClose} />);
    act(() => {
      fireEvent.click(screen.getAllByTestId('playbook-card')[0]);
    });
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(onClose).not.toHaveBeenCalled();
    act(() => {
      fireEvent.click(screen.getByText('close-presentation'));
    });
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    // No on-screen back arrow: the phone's back button closes the library.
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    act(() => { window.dispatchEvent(new PopStateEvent('popstate')); });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  /**
   * The iOS home-screen app has no back gesture: the library needs its own
   * X there (and on desktop), as every modal has. Hidden where back exists.
   * @critical
   */
  it('shows a close X where there is no back gesture, and none on a phone with back', () => {
    const onClose = jest.fn();
    const { unmount } = render(<PlaybookLibrary isOpen onClose={onClose} />);
    act(() => {
      fireEvent.click(screen.getByTestId('playbook-library-close'));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    unmount();

    const original = window.matchMedia;
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: () => ({ matches: false, addEventListener: jest.fn(), removeEventListener: jest.fn() }),
    });
    try {
      render(<PlaybookLibrary isOpen onClose={jest.fn()} />);
      expect(screen.queryByTestId('playbook-library-close')).toBeNull();
    } finally {
      Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: original });
    }
  });
});

/**
 * Format pre-filter (owner 2026-12-23): the team's format is chosen when the library opens (futsal
 * teams futsal, football by the age group's format) and the view opens on MatchOps; "Suodata" changes
 * it (5v5 · 8v8 · 11v11 · Futsal · Kaikki). The collection row: club collections with concepts of the
 * format, then "MatchOps <format>".
 * @critical
 */
describe('format pre-filter', () => {
  it("picks the team's format by sport and age group; unknown = none", () => {
    expect(formatForTeam({ ageGroup: 'U7' })).toBe('5v5');
    expect(formatForTeam({ ageGroup: 'U12' })).toBe('8v8');
    expect(formatForTeam({ ageGroup: 'U15' })).toBe('11v11');
    expect(formatForTeam({ gameType: 'futsal' })).toBe('futsal');
    expect(formatForTeam({ ageGroup: 'P12' })).toBeNull();
    expect(formatForTeam({ ageGroup: 'U10', gameType: 'soccer' })).toBe('5v5');
    expect(formatForTeam({ ageGroup: 'u11' })).toBe('8v8');
    expect(formatForTeam({ ageGroup: 'U13' })).toBe('8v8');
    expect(formatForTeam({ ageGroup: 'U14' })).toBe('11v11');
    expect(formatForTeam({ ageGroup: 'U9', gameType: 'futsal' })).toBe('futsal');
    expect(formatForTeam({})).toBeNull();
    expect(formatForTeam(null)).toBeNull();
  });

  const builtIns: Playbook[] = [
    { id: 'matchops-5v5', name: 'MatchOps: 5v5-perusteet', builtIn: true, concepts: [c('f1', 'Hyökkääminen', '5v5')] },
    { id: 'matchops-8v8', name: 'MatchOps: 8v8-perusteet', builtIn: true, concepts: [c('e1', 'Hyökkääminen', '8v8')] },
    { id: 'matchops-11v11', name: 'MatchOps: 11v11-perusteet', builtIn: true, concepts: [c('l1', 'Hyökkääminen', '11v11')] },
    { id: 'matchops-futsal', name: 'MatchOps: futsalin perusteet', builtIn: true, concepts: [c('fu1', 'Hyökkääminen', '5v5', { sport: 'futsal' })] },
  ];
  const segments = () =>
    within(screen.getByRole('group', { name: 'Collection' }))
      .getAllByRole('button')
      .map((b) => b.textContent);
  const titles = () => screen.queryAllByTestId('playbook-card').map((el) => within(el).getByText(/^Title /).textContent);

  beforeEach(() => {
    mockStatus = 'ready';
    mockPlaybooks = [{ id: 'club', name: 'Club book', builtIn: false, concepts: BOOK }, ...builtIns];
  });

  it("a U12 team: 8v8 chosen, on MatchOps 8v8 beside the club collection; no 'Show all' and no divider row", () => {
    render(<PlaybookLibrary isOpen onClose={jest.fn()} team={{ ageGroup: 'U12', gameType: 'soccer' }} />);
    expect(screen.getByTestId('playbook-playbook-name')).toHaveTextContent('MatchOps: 8v8-perusteet');
    expect(titles()).toEqual(['Title e1']);
    expect(segments()).toEqual(['Own', 'Club book', 'MatchOps 8v8']);
    expect(screen.getByRole('button', { name: 'MatchOps 8v8' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByTestId('playbook-show-all')).toBeNull();
    // The club collection, in the same format.
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Club book' }));
    });
    expect(titles()).toEqual(['Title b1', 'Title a1', 'Title d1', 'Title t1', 'Title x1']);
    expect(screen.getByTestId('playbook-playbook-name')).toHaveTextContent('Club book');
  });

  it("the format sheet: the team's format named; a chip applies at once; Kaikki brings every format", () => {
    render(<PlaybookLibrary isOpen onClose={jest.fn()} team={{ ageGroup: 'U12', gameType: 'soccer' }} />);
    act(() => {
      fireEvent.click(screen.getByTestId('playbook-format-open'));
    });
    expect(screen.getByTestId('playbook-format-team')).toHaveTextContent('Your team: 8v8');
    expect(screen.getByTestId('playbook-format-8v8')).toHaveAttribute('aria-pressed', 'true');
    expect(within(screen.getByTestId('playbook-format-chips')).getAllByRole('button').map((b) => b.textContent)).toEqual([
      '5v5',
      '8v8',
      '11v11',
      'Futsal',
      'All',
    ]);
    act(() => {
      fireEvent.click(screen.getByTestId('playbook-format-11v11'));
    });
    // The list behind follows; the club collection has no 11v11 but stays on the row.
    expect(titles()).toEqual(['Title l1']);
    expect(screen.getByTestId('playbook-format-done')).toHaveTextContent('Show 1');
    // Escape closes the sheet, not the library.
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(screen.queryByTestId('playbook-format-sheet')).toBeNull();
    expect(screen.getByTestId('playbook-library')).toBeInTheDocument();
    expect(segments()).toEqual(['Own', 'Club book', 'MatchOps 11v11']);
    pickFormat('all');
    expect(segments()).toEqual(['Own', 'Club book', 'MatchOps']);
    expect(screen.getByTestId('playbook-playbook-name')).toHaveTextContent('MatchOps: all basics');
    expect(sectionTitles()).toEqual(['5v5', '8v8', '11v11', 'Futsal']);
    expect(titles()).toEqual(['Title f1', 'Title e1', 'Title l1', 'Title fu1']);
  });

  it('a futsal team opens on the futsal basics; a club collection without futsal stays offered and brings its formats', () => {
    render(<PlaybookLibrary isOpen onClose={jest.fn()} team={{ ageGroup: 'U12', gameType: 'futsal' }} />);
    expect(screen.getByTestId('playbook-playbook-name')).toHaveTextContent('MatchOps: futsalin perusteet');
    expect(titles()).toEqual(['Title fu1']);
    expect(segments()).toEqual(['Own', 'Club book', 'MatchOps Futsal']);
    // Two formats (5v5, 8v8): Kaikki.
    openClub();
    expect(screen.getByTestId('playbook-playbook-name')).toHaveTextContent('Club book');
    expect(titles()).toHaveLength(6);
    expect(screen.getByTestId('playbook-format-open')).not.toHaveAttribute('data-on');
    expect(segments()).toEqual(['Own', 'Club book', 'MatchOps']);
  });

  it('a single-format club collection tapped from another format brings its format', () => {
    mockPlaybooks = [{ id: 'club8', name: 'Eight', builtIn: false, concepts: [c('k1', 'Perusteet', '8v8')] }, ...builtIns];
    render(<PlaybookLibrary isOpen onClose={jest.fn()} team={{ ageGroup: 'U9' }} />);
    expect(segments()).toEqual(['Own', 'Eight', 'MatchOps 5v5']);
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Eight' }));
    });
    expect(titles()).toEqual(['Title k1']);
    expect(segments()).toEqual(['Own', 'Eight', 'MatchOps 8v8']);
  });

  it('no team, or no known age group: every format, opened on ours', () => {
    const { unmount } = render(<PlaybookLibrary isOpen onClose={jest.fn()} />);
    expect(segments()).toEqual(['Own', 'Club book', 'MatchOps']);
    expect(screen.getByTestId('playbook-playbook-name')).toHaveTextContent('MatchOps: all basics');
    unmount();
    render(<PlaybookLibrary isOpen onClose={jest.fn()} team={{ ageGroup: '' }} />);
    expect(screen.getByTestId('playbook-format-open')).not.toHaveAttribute('data-on');
    expect(segments()).toHaveLength(3);
  });
});
