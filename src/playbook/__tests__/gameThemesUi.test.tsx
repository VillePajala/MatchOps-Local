/**
 * Playbook game themes in the UI: the library's selection mode (the picker)
 * and the themes control in the game forms.
 * @integration
 */
import React from 'react';
import { render, screen, fireEvent, act, within } from '@testing-library/react';
import PlaybookLibrary from '../PlaybookLibrary';
import GameThemesControl from '../GameThemesControl';
import type { Concept } from '../types';
import type { Playbook, PlaybooksStatus } from '../usePlaybooks';
import type { PresentationSequence } from '../PlaybookPresentation';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string, options?: Record<string, unknown>) => {
      const text = fallback || key;
      if (!options) return text;
      return text.replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String(options[name] ?? ''));
    },
  }),
}));

// The presentation is tested on its own; here: which concept, and the sequence's "next".
jest.mock('../PlaybookPresentation', () => ({
  __esModule: true,
  default: ({
    concept,
    onClose,
    sequence,
    startAtEnd,
    initialFocus,
  }: {
    concept: Concept;
    onClose: () => void;
    sequence?: PresentationSequence;
    startAtEnd?: boolean;
    initialFocus?: boolean;
  }) => (
    <div data-testid="presentation">
      <span data-testid="initial-focus">{String(initialFocus)}</span>
      <span data-testid="presenting">{concept.id}</span>
      {sequence && <span data-testid="sequence">{`${sequence.index + 1}/${sequence.total}`}</span>}
      {sequence && <button onClick={() => sequence.onNext({ focus: false })}>next-theme</button>}
      {sequence?.onPrev && <button onClick={() => sequence.onPrev?.({ focus: false })}>previous-theme</button>}
      {startAtEnd && <span data-testid="at-end" />}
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
const c = (id: string, phase = 'Hyökkääminen'): Concept => ({
  id,
  title: `Title ${id}`,
  phase,
  format: '8v8',
  version: 1,
  players: [
    { id: 'p', side: 'us', start: [30, 60] },
    { id: 'o', side: 'opp', start: [30, 40] },
  ],
  steps: [{ title: 'First', text: 'Plain text', ball: 'p' }],
});

const CLUB: Playbook = { id: 'club', name: 'Club', builtIn: false, concepts: [c('a'), c('b'), c('d', 'Puolustaminen')] };

beforeEach(() => {
  mockPlaybooks = [CLUB];
  mockStatus = 'ready';
});

describe('picker (library selection mode)', () => {
  it('picks several concepts in tap order and hands them back on Done', () => {
    const onDone = jest.fn();
    render(<PlaybookLibrary isOpen onClose={jest.fn()} selection={{ initial: [], onDone }} />);

    const cards = screen.getAllByTestId('playbook-card');
    const byTitle = (title: string) => cards.find((el) => el.textContent?.includes(title)) as HTMLElement;
    fireEvent.click(byTitle('Title b'));
    fireEvent.click(byTitle('Title a'));

    expect(byTitle('Title b')).toHaveAttribute('aria-pressed', 'true');
    expect(byTitle('Title d')).toHaveAttribute('aria-pressed', 'false');
    const marks = screen.getAllByTestId('playbook-pick-mark').map((m) => m.textContent);
    expect(marks.filter(Boolean).sort()).toEqual(['1', '2']);
    expect(screen.getByTestId('playbook-pick-count')).toHaveTextContent('2 chosen');

    fireEvent.click(screen.getByTestId('playbook-pick-done'));
    expect(onDone).toHaveBeenCalledWith([
      { playbookId: 'club', conceptId: 'b' },
      { playbookId: 'club', conceptId: 'a' },
    ]);
  });

  it('a second tap unpicks; the starting selection is shown as picked', () => {
    const onDone = jest.fn();
    render(
      <PlaybookLibrary
        isOpen
        onClose={jest.fn()}
        selection={{ initial: [{ playbookId: 'club', conceptId: 'a' }], onDone }}
      />,
    );
    const cardA = screen.getAllByTestId('playbook-card').find((el) => el.textContent?.includes('Title a')) as HTMLElement;
    expect(cardA).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(cardA);
    expect(cardA).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByTestId('playbook-pick-done'));
    expect(onDone).toHaveBeenCalledWith([]);
  });

  it('the eye previews a concept without picking it', () => {
    render(<PlaybookLibrary isOpen onClose={jest.fn()} selection={{ initial: [], onDone: jest.fn() }} />);
    fireEvent.click(screen.getAllByTestId('playbook-preview')[0]);
    expect(screen.getByTestId('presenting')).toBeInTheDocument();
    fireEvent.click(screen.getByText('close-presentation'));
    expect(screen.getByTestId('playbook-pick-count')).toHaveTextContent('No theme chosen');
  });

  /** @edge-case a withdrawn grant must not crash the picker or silently drop the pick */
  it('lists a picked concept the account can no longer read as unavailable, removable', () => {
    const onDone = jest.fn();
    const gone = { playbookId: 'other-club', conceptId: 'secret' };
    render(
      <PlaybookLibrary
        isOpen
        onClose={jest.fn()}
        selection={{ initial: [gone, { playbookId: 'club', conceptId: 'a' }], onDone }}
      />,
    );
    const panel = screen.getByTestId('playbook-unavailable');
    expect(panel).toHaveTextContent('No longer available');
    expect(panel).toHaveTextContent('Theme 1');
    expect(panel).not.toHaveTextContent('secret');

    // Kept unless removed...
    fireEvent.click(screen.getByTestId('playbook-pick-done'));
    expect(onDone).toHaveBeenLastCalledWith([gone, { playbookId: 'club', conceptId: 'a' }]);
    // ...and removable.
    fireEvent.click(within(panel).getByRole('button', { name: 'Remove' }));
    expect(screen.queryByTestId('playbook-unavailable')).toBeNull();
    fireEvent.click(screen.getByTestId('playbook-pick-done'));
    expect(onDone).toHaveBeenLastCalledWith([{ playbookId: 'club', conceptId: 'a' }]);
  });

  it('does not call anything unavailable while the club playbooks are still loading', () => {
    mockStatus = 'loading';
    mockPlaybooks = [];
    render(
      <PlaybookLibrary
        isOpen
        onClose={jest.fn()}
        selection={{ initial: [{ playbookId: 'club', conceptId: 'a' }], onDone: jest.fn() }}
      />,
    );
    expect(screen.queryByTestId('playbook-unavailable')).toBeNull();
  });

  it('the close button cancels without handing anything back', () => {
    const onClose = jest.fn();
    const onDone = jest.fn();
    render(<PlaybookLibrary isOpen onClose={onClose} selection={{ initial: [], onDone }} />);
    fireEvent.click(screen.getByTestId('playbook-pick-cancel'));
    expect(onClose).toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });
});

describe('themes in the game forms', () => {
  it('lists the picked themes in order with show and change actions', () => {
    render(
      <GameThemesControl
        themes={[
          { playbookId: 'club', conceptId: 'b' },
          { playbookId: 'club', conceptId: 'a' },
        ]}
        onChange={jest.fn()}
       
      />,
    );
    const items = within(screen.getByTestId('game-theme-list')).getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual([expect.stringContaining('Title b'), expect.stringContaining('Title a')]);
    expect(screen.getByTestId('game-theme-show')).toHaveTextContent('Show themes');
    expect(screen.getByTestId('game-theme-edit')).toBeInTheDocument();
  });

  it('empty: a hint and "Choose themes" (opens the picker), no show button', () => {
    render(<GameThemesControl themes={[]} onChange={jest.fn()} />);
    expect(screen.queryByTestId('game-theme-show')).toBeNull();
    expect(screen.getByTestId('game-theme-choose')).toHaveTextContent('Choose themes');
    fireEvent.click(screen.getByTestId('game-theme-choose'));
    expect(screen.getByTestId('playbook-library')).toBeInTheDocument();
  });

  it('one: "Show theme" opens its presentation, without a sequence', () => {
    render(<GameThemesControl themes={[{ playbookId: 'club', conceptId: 'b' }]} onChange={jest.fn()} />);
    expect(screen.getByTestId('game-theme-show')).toHaveTextContent('Show theme');
    fireEvent.click(screen.getByTestId('game-theme-show'));
    expect(screen.getByTestId('presenting')).toHaveTextContent('b');
    expect(screen.queryByTestId('sequence')).toBeNull();
    // A match opens straight in the players' view (option A): Close returns to the match's themes.
    expect(screen.getByTestId('initial-focus')).toHaveTextContent('true');
    fireEvent.click(screen.getByText('close-presentation'));
    expect(screen.queryByTestId('presentation')).toBeNull();
    expect(screen.getByTestId('game-theme-field')).toBeInTheDocument();
  });

  it('many: the presentation steps through them in pick order', () => {
    render(
      <GameThemesControl
        themes={[
          { playbookId: 'club', conceptId: 'd' },
          { playbookId: 'club', conceptId: 'a' },
        ]}
        onChange={jest.fn()}
      />,
    );
    fireEvent.click(screen.getByTestId('game-theme-show'));
    expect(screen.getByTestId('presenting')).toHaveTextContent('d');
    expect(screen.getByTestId('sequence')).toHaveTextContent('1/2');
    fireEvent.click(screen.getByText('next-theme'));
    expect(screen.getByTestId('presenting')).toHaveTextContent('a');
    expect(screen.getByTestId('sequence')).toHaveTextContent('2/2');
    expect(screen.queryByTestId('at-end')).toBeNull();
    // Back from the second theme reopens the first at its end.
    fireEvent.click(screen.getByText('previous-theme'));
    expect(screen.getByTestId('presenting')).toHaveTextContent('d');
    expect(screen.getByTestId('sequence')).toHaveTextContent('1/2');
    expect(screen.getByTestId('at-end')).toBeInTheDocument();
  });

  /** @edge-case */
  it('an unavailable theme reads "Not available" and is skipped by the presentation', () => {
    render(
      <GameThemesControl
        themes={[
          { playbookId: 'gone', conceptId: 'x' },
          { playbookId: 'club', conceptId: 'a' },
        ]}
        onChange={jest.fn()}
      />,
    );
    const items = within(screen.getByTestId('game-theme-list')).getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual([expect.stringContaining('Not available'), expect.stringContaining('Title a')]);
    fireEvent.click(screen.getByTestId('game-theme-show'));
    expect(screen.getByTestId('presenting')).toHaveTextContent('a');
    expect(screen.queryByTestId('sequence')).toBeNull();
  });

  /** @edge-case */
  it('only unavailable themes: no show button, but they can still be changed', () => {
    render(<GameThemesControl themes={[{ playbookId: 'gone', conceptId: 'x' }]} onChange={jest.fn()} />);
    expect(screen.queryByTestId('game-theme-show')).toBeNull();
    fireEvent.click(screen.getByTestId('game-theme-edit'));
    expect(screen.getByTestId('playbook-library')).toBeInTheDocument();
  });

  it('"Change themes" opens the picker and Done saves the new selection', async () => {
    const onChange = jest.fn();
    render(<GameThemesControl themes={[{ playbookId: 'club', conceptId: 'a' }]} onChange={onChange} />);
    fireEvent.click(screen.getByTestId('game-theme-edit'));
    const cardB = screen.getAllByTestId('playbook-card').find((el) => el.textContent?.includes('Title b')) as HTMLElement;
    fireEvent.click(cardB);
    await act(async () => {
      fireEvent.click(screen.getByTestId('playbook-pick-done'));
    });
    expect(onChange).toHaveBeenCalledWith([
      { playbookId: 'club', conceptId: 'a' },
      { playbookId: 'club', conceptId: 'b' },
    ]);
    expect(screen.queryByTestId('playbook-library')).toBeNull();
  });
});

/**
 * The theme picker narrows by the game's sport and age group exactly as the library does for Home's
 * team (formatForTeam): the format chosen, MatchOps of that format, club collections that have it.
 * @integration
 */
describe("picker: the game's age-group pre-filter", () => {
  const ours = (id: string, concept: string, format: Concept['format'], sport?: 'futsal'): Playbook => ({
    id,
    name: id,
    builtIn: true,
    concepts: [{ ...c(concept), format, ...(sport ? { sport } : {}) }],
  });
  const BUILT_INS = [
    ours('matchops-5v5', 'v5', '5v5'),
    ours('matchops-8v8', 'v8', '8v8'),
    ours('matchops-11v11', 'v11', '11v11'),
    ours('matchops-futsal', 'fu', '5v5', 'futsal'),
  ];
  const segments = () =>
    within(screen.getByRole('group', { name: 'Collection' }))
      .getAllByRole('button')
      .map((b) => b.textContent);
  const pickFormat = (key: string) => {
    fireEvent.click(screen.getByTestId('playbook-format-open'));
    fireEvent.click(screen.getByTestId(`playbook-format-${key}`));
    fireEvent.click(screen.getByTestId('playbook-format-done'));
  };

  beforeEach(() => {
    mockPlaybooks = [CLUB, ...BUILT_INS];
  });

  it('a U12 football game: 8v8 chosen, MatchOps 8v8 beside the club collection', () => {
    render(<GameThemesControl themes={[]} onChange={jest.fn()} team={{ gameType: 'soccer', ageGroup: 'U12' }} />);
    fireEvent.click(screen.getByTestId('game-theme-choose'));
    expect(screen.getByTestId('playbook-playbook-name')).toHaveTextContent('matchops-8v8');
    expect(segments()).toEqual(['Club', 'MatchOps 8v8']);
    expect(screen.getByTestId('playbook-format-open')).toHaveAttribute('data-on', 'true');
  });

  it('a U9 football game: 5v5 chosen; the club collection (no 5v5) stays offered; Kaikki brings every format', () => {
    render(<GameThemesControl themes={[]} onChange={jest.fn()} team={{ gameType: 'soccer', ageGroup: 'U9' }} />);
    fireEvent.click(screen.getByTestId('game-theme-choose'));
    expect(screen.getByTestId('playbook-playbook-name')).toHaveTextContent('matchops-5v5');
    expect(segments()).toEqual(['Club', 'MatchOps 5v5']);
    pickFormat('all');
    expect(segments()).toEqual(['Club', 'MatchOps']);
    // Still on ours, now every format in sections.
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.childNodes[0].textContent)).toEqual(['5v5', '8v8', '11v11', 'Futsal']);
  });

  it('a futsal game: the futsal basics', () => {
    render(<GameThemesControl themes={[]} onChange={jest.fn()} team={{ gameType: 'futsal', ageGroup: 'U12' }} />);
    fireEvent.click(screen.getByTestId('game-theme-choose'));
    expect(screen.getByTestId('playbook-playbook-name')).toHaveTextContent('matchops-futsal');
    expect(segments()).toEqual(['Club', 'MatchOps Futsal']);
    expect(screen.getAllByTestId('playbook-card')).toHaveLength(1);
  });

  it('no age group on the game: every format, opened on ours', () => {
    render(<GameThemesControl themes={[]} onChange={jest.fn()} team={{ gameType: 'soccer', ageGroup: '' }} />);
    fireEvent.click(screen.getByTestId('game-theme-choose'));
    expect(screen.getByTestId('playbook-format-open')).not.toHaveAttribute('data-on');
    expect(segments()).toEqual(['Club', 'MatchOps']);
    expect(screen.getByTestId('playbook-playbook-name')).toHaveTextContent('MatchOps: all basics');
  });

  it('picks from two collections at once; a theme from a hidden format stays picked and is handed back on Done', async () => {
    const onChange = jest.fn();
    render(
      <GameThemesControl
        themes={[{ playbookId: 'matchops-11v11', conceptId: 'v11' }]}
        onChange={onChange}
        team={{ gameType: 'soccer', ageGroup: 'U12' }}
      />,
    );
    fireEvent.click(screen.getByTestId('game-theme-edit'));
    expect(screen.getByTestId('playbook-playbook-name')).toHaveTextContent('matchops-8v8');
    // The 11v11 pick is out of view: the bar says so.
    expect(screen.getByTestId('playbook-pick-count')).toHaveTextContent('1 chosen · 1 elsewhere');
    fireEvent.click(screen.getAllByTestId('playbook-card')[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Club' }));
    fireEvent.click(screen.getAllByTestId('playbook-card')[0]);
    await act(async () => {
      fireEvent.click(screen.getByTestId('playbook-pick-done'));
    });
    expect(onChange).toHaveBeenCalledWith([
      { playbookId: 'matchops-11v11', conceptId: 'v11' },
      { playbookId: 'matchops-8v8', conceptId: 'v8' },
      { playbookId: 'club', conceptId: 'a' },
    ]);
  });
});
