import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { drill, session } from '../../../tests/fixtures/training';
import DrillPicker from '../DrillPicker';
import ThemePracticeSheet from '../ThemePracticeSheet';
import type { Drill, TrainingSession } from '../types';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string | Record<string, unknown>, options?: Record<string, unknown>) => {
      const vars = (typeof fallback === 'object' ? fallback : options) ?? {};
      // Plural keys: the test reads the count from the text.
      const text = typeof fallback === 'string' ? fallback : key;
      return text.replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String(vars[name] ?? ''));
    },
  }),
}));
const mockShowToast = jest.fn();
jest.mock('@/contexts/ToastProvider', () => ({ useToast: () => ({ showToast: mockShowToast }) }));

// jsdom has no PointerEvent: without one fireEvent.pointer* drops clientX / clientY / pointerId / button.
if (typeof window.PointerEvent === 'undefined') {
  class TestPointerEvent extends MouseEvent {
    pointerId: number;
    pointerType: string;
    isPrimary: boolean;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 1;
      this.pointerType = init.pointerType ?? 'touch';
      this.isPrimary = init.isPrimary ?? true;
    }
  }
  (window as unknown as { PointerEvent: typeof TestPointerEvent }).PointerEvent = TestPointerEvent;
}

const own: Drill[] = [
  drill({ id: 'pass', name: 'Passing square', category: 'technical', focusTags: ['passing'], playersMin: 4, playersMax: 12 }),
  drill({ id: 'shoot', name: 'Shooting lane', category: 'finishing', focusTags: ['shooting'], playersMin: 4, playersMax: 8 }),
  drill({ id: 'game', name: 'Final game', category: 'game', playersMin: 8, playersMax: 20 }),
  drill({ id: 'fresh', name: 'Brand new', category: 'technical', focusTags: ['dribbling'] }),
];
const starters: Drill[] = [
  drill({ id: 'starter_warm', name: 'Gate tag', category: 'warmup', focusTags: ['warmup'], source: 'starter', ageMin: 9, ageMax: 11 }),
  drill({ id: 'starter_pass', name: 'Passing gates', category: 'technical', focusTags: ['passing'], source: 'starter' }),
];
const history: TrainingSession[] = [
  session({ id: 'old', date: '2026-11-10', theme: 'Passing', blocks: [{ id: 'x', type: 'activity', phase: 'main', minutes: 10, drillId: 'starter_pass' }] }),
  session({ id: 'old2', date: '2026-11-20', theme: 'Shooting', blocks: [{ id: 'y', type: 'activity', phase: 'main', minutes: 10, drillId: 'shoot' }] }),
];

const names = (el: HTMLElement) =>
  within(el)
    .queryAllByRole('button')
    .filter((b) => b.hasAttribute('data-drill-id'))
    .map((b) => b.getAttribute('data-drill-id'));

const renderPicker = (theme?: string) => {
  const onPick = jest.fn();
  render(<DrillPicker drills={own} starterDrills={starters} sessions={history} theme={theme} title="Add a drill" onPick={onPick} onClose={jest.fn()} />);
  return { onPick };
};

describe('DrillPicker (#14)', () => {
  /** U18: a row's name is the drill's text, not the picture's labels or its phases badge. */
  it("a row's accessible name leaves out the picture's text", () => {
    const pictured = drill({
      id: 'pic',
      name: 'Pictured drill',
      category: 'technical',
      diagram: {
        ...drill().diagram!,
        texts: [{ x: 30, y: 30, text: '8–10 m' }],
        phases: [{ at: {}, arrows: [] }],
      },
    });
    render(<DrillPicker drills={[pictured]} starterDrills={[]} sessions={[]} title="Add a drill" onPick={jest.fn()} onClose={jest.fn()} />);
    const row = screen.getByRole('button', { name: /^Pictured drill/ });
    expect(row).toHaveTextContent('8–10 m');
    expect(screen.queryByRole('button', { name: /8–10 m/ })).not.toBeInTheDocument();
  });

  /** @critical The owner's order: theme matches, recently used, then by category. */
  it('lists theme matches first, then recently used, then the rest by category', () => {
    renderPicker('Passing');
    const sections = screen.getAllByTestId(/^drill-picker-section-/).map((s) => s.getAttribute('data-testid'));
    expect(sections).toEqual([
      'drill-picker-section-theme',
      'drill-picker-section-recent',
      'drill-picker-section-shelf-warmup',
      'drill-picker-section-shelf-technique',
      'drill-picker-section-shelf-games',
    ]);
    const theme = screen.getByTestId('drill-picker-section-theme');
    expect(within(theme).getByRole('heading')).toHaveTextContent('Suits the theme: Passing');
    // Used last time with this theme first.
    expect(names(theme)).toEqual(['starter_pass', 'pass']);
    expect(within(theme).getAllByTestId('drill-picker-note')[0]).toHaveTextContent('Used last time with this theme');
    expect(names(screen.getByTestId('drill-picker-section-recent'))).toEqual(['shoot']);
    // Never used: said only of the coach's own drills.
    expect(within(screen.getByTestId('drill-picker-section-shelf-technique')).getByTestId('drill-picker-note')).toHaveTextContent('Not used yet');
  });

  it('category chips (Omat included), a focus tag, the player count and the search narrow the list; one tap picks', () => {
    const { onPick } = renderPicker();
    const all = () => names(screen.getByTestId('drill-picker'));
    fireEvent.click(screen.getByTestId('drill-picker-shelf-finishing'));
    expect(all()).toEqual(['shoot']);
    fireEvent.click(screen.getByTestId('drill-picker-shelf-own'));
    expect(all().sort()).toEqual(['fresh', 'game', 'pass', 'shoot']);
    fireEvent.click(screen.getByTestId('drill-picker-shelf-all'));
    fireEvent.click(screen.getAllByTestId('drill-picker-tag').find((b) => b.textContent === 'Passing') as HTMLElement);
    expect(all().sort()).toEqual(['pass', 'starter_pass']);
    fireEvent.click(screen.getAllByTestId('drill-picker-tag').find((b) => b.textContent === 'Passing') as HTMLElement);
    fireEvent.change(screen.getByTestId('drill-picker-players'), { target: { value: '16' } });
    expect(all()).toEqual(['game']);
    fireEvent.change(screen.getByTestId('drill-picker-players'), { target: { value: '' } });
    fireEvent.change(screen.getByTestId('drill-picker-search'), { target: { value: 'dribbling' } });
    expect(all()).toEqual(['fresh']);
    fireEvent.change(screen.getByTestId('drill-picker-search'), { target: { value: 'zzz' } });
    expect(screen.getByTestId('drill-picker-no-results')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    fireEvent.click(screen.getAllByTestId('drill-picker-item')[0]);
    expect(onPick).toHaveBeenCalledTimes(1);
  });

  /** #31: the age filter starts on the practice's age group; drills for other ages go; never an empty list. @critical */
  it("the age filter starts on the practice's age group, can be changed, and never empties the list", () => {
    const aged: Drill[] = [
      drill({ id: 'kids', name: 'Kids game', category: 'game', ageMin: 6, ageMax: 9 }),
      drill({ id: 'teens', name: 'Teen game', category: 'game', ageMin: 13, ageMax: 15 }),
      drill({ id: 'any', name: 'Any game', category: 'game' }),
    ];
    render(
      <DrillPicker
        drills={aged}
        starterDrills={starters}
        title="Add a drill"
        practiceAge={{ label: 'U10', range: { min: 9, max: 10 } }}
        onPick={jest.fn()}
        onClose={jest.fn()}
      />,
    );
    const select = screen.getByTestId('drill-picker-age') as HTMLSelectElement;
    expect(select.value).toBe('9-10');
    expect(select.options[select.selectedIndex].textContent).toBe('U10 (9\u2060–\u206010\u00a0yrs)');
    const shown = () => names(screen.getByTestId('drill-picker'));
    // 9-10: the kids drill (6-9) and the starter for 9-11 suit, the drills without ages stay, the teens drill goes.
    expect(shown()).toEqual(expect.arrayContaining(['kids', 'any', 'starter_warm', 'starter_pass']));
    expect(shown()).not.toContain('teens');
    // The row says the ages.
    expect(screen.getByRole('button', { name: /^Kids game/ }).textContent).toContain('6\u2060–\u20609\u00a0yrs');
    fireEvent.change(select, { target: { value: '13-15' } });
    expect(shown()).toContain('teens');
    expect(shown()).not.toContain('kids');
    fireEvent.change(select, { target: { value: '' } });
    expect(shown()).toHaveLength(5);
    expect(screen.queryByTestId('drill-picker-age-note')).not.toBeInTheDocument();
  });

  it('nothing for the age: the list without the filter and a note', () => {
    render(
      <DrillPicker
        drills={[drill({ id: 'teens', name: 'Teen game', category: 'game', ageMin: 13, ageMax: 15 })]}
        title="Add a drill"
        practiceAge={{ label: 'U8', range: { min: 7, max: 8 } }}
        onPick={jest.fn()}
        onClose={jest.fn()}
      />,
    );
    expect(names(screen.getByTestId('drill-picker'))).toEqual(['teens']);
    expect(screen.getByTestId('drill-picker-age-note').textContent).toBe('No drills for U8 (7\u2060–\u20608\u00a0yrs) – showing all.');
  });
});

describe('ThemePracticeSheet: the theme tick list (#28 / #29)', () => {
  const lib = [
    ...own,
    drill({ id: 'pass2', name: 'Pass and move', category: 'rondo', focusTags: ['passing'] }),
    drill({ id: 'pass3', name: 'Wall passes', category: 'technical', focusTags: ['passing'] }),
  ];
  const rows = () => screen.getAllByTestId('theme-practice-item');
  const rowOf = (id: string) => rows().find((r) => r.getAttribute('data-drill-id') === id) as HTMLElement;
  const ticks = () => rows().map((r) => (within(r).getByTestId('theme-practice-tick') as HTMLInputElement).checked);
  const total = () => screen.getByTestId('theme-practice-total').textContent;
  beforeEach(() => mockShowToast.mockClear());

  /** @critical Every match as a tick list (own first), pre-ticked to the length; no roles and no "Swap". */
  it('lists the matching drills without roles, pre-ticked; any row toggles; the footer counts', () => {
    const onApply = jest.fn();
    render(<ThemePracticeSheet sessions={history} drills={lib} starterDrills={starters} initialMinutes={75} onApply={onApply} onClose={jest.fn()} />);
    expect(screen.getByTestId('theme-practice-hint')).toBeInTheDocument();
    expect(screen.getByTestId('theme-practice-apply')).toBeDisabled();

    fireEvent.click(screen.getAllByTestId('theme-practice-chip').find((b) => b.textContent === 'Passing') as HTMLElement);
    expect(within(screen.getByTestId('theme-practice-matching')).getByRole('heading')).toHaveTextContent('Drills that suit the theme');
    // Own A-Z, then the starter used last time with this theme.
    expect(rows().map((r) => r.getAttribute('data-drill-id'))).toEqual(['pass2', 'pass', 'pass3', 'starter_pass']);
    expect(screen.queryByTestId('theme-practice-others')).not.toBeInTheDocument();
    // No roles anywhere: no slot, no warm-up / final-game label, no "Suits the theme", no swap.
    for (const r of rows()) expect(r).not.toHaveAttribute('data-slot');
    expect(screen.getByTestId('theme-practice').textContent).not.toMatch(/Warm-up|Final game|Theme drill|Suits the theme|Swap/);
    expect(screen.queryByTestId('theme-practice-swap')).not.toBeInTheDocument();
    // The meta: minutes, then what the library learned (lower case after the dot); the name clamps to two lines.
    expect(within(rowOf('starter_pass')).getByTestId('theme-practice-meta')).toHaveTextContent('12 min · used last time with this theme');
    expect(within(rowOf('pass')).getByTestId('theme-practice-meta')).toHaveTextContent('12 min · not used yet');
    expect(within(rowOf('pass')).getByTestId('theme-practice-name').className).toContain('line-clamp-2');
    // 4 x 12 min fit in 75: all ticked.
    expect(ticks()).toEqual([true, true, true, true]);
    expect(total()).toBe('4 drills · 48 / 75 min');

    // The whole row toggles (the checkbox sits in the row's label).
    fireEvent.click(within(rowOf('pass')).getByTestId('theme-practice-name'));
    expect(ticks()).toEqual([true, false, true, true]);
    expect(total()).toBe('3 drills · 36 / 75 min');
    fireEvent.click(within(rowOf('pass')).getByTestId('theme-practice-tick'));
    expect(total()).toBe('4 drills · 48 / 75 min');

    // Untick two, tick one back: added in the list order, not the tick order.
    fireEvent.click(within(rowOf('pass2')).getByTestId('theme-practice-tick'));
    fireEvent.click(within(rowOf('pass3')).getByTestId('theme-practice-tick'));
    fireEvent.click(within(rowOf('pass2')).getByTestId('theme-practice-tick'));
    expect(total()).toBe('3 drills · 36 / 75 min');
    fireEvent.click(screen.getByTestId('theme-practice-apply'));
    const { theme, minutes, blocks } = onApply.mock.calls[0][0];
    expect(theme).toBe('Passing');
    expect(minutes).toBe(75);
    expect(blocks.map((b: { drillId: string }) => b.drillId)).toEqual(['pass2', 'pass', 'starter_pass']);
    expect(blocks.map((b: { minutes: number }) => b.minutes)).toEqual([12, 12, 12]);
  });

  /** @critical #29: the count chips tick that many and split the length; "Jaa aika tasan" splits the ticked ones, with Undo. */
  it('count chips and the even split (with Undo)', () => {
    const onApply = jest.fn();
    render(<ThemePracticeSheet sessions={history} drills={lib} starterDrills={starters} initialTheme="Passing" initialMinutes={75} onApply={onApply} onClose={jest.fn()} />);
    expect(screen.getByTestId('theme-practice-count-5')).toBeDisabled(); // only 4 drills listed
    fireEvent.click(screen.getByTestId('theme-practice-count-3'));
    expect(ticks()).toEqual([true, true, true, false]);
    expect(screen.getByTestId('theme-practice-count-3')).toHaveAttribute('aria-pressed', 'true');
    expect(total()).toBe('3 drills · 75 / 75 min');
    // r38 A8 (owner): no hint under the chips (it sat behind the bottom bar, which already shows the count).
    expect(screen.queryByTestId('theme-practice-count-hint')).toBeNull();
    expect(within(rowOf('pass2')).getByTestId('theme-practice-meta')).toHaveTextContent(/^25 min/);

    // A fourth ticked at its own 12 min, then split evenly: 75 over 4 in fives, the leftover to the longest.
    fireEvent.click(within(rowOf('starter_pass')).getByTestId('theme-practice-tick'));
    expect(total()).toBe('4 drills · 87 / 75 min');
    fireEvent.click(screen.getByTestId('theme-practice-split'));
    expect(total()).toBe('4 drills · 75 / 75 min');
    expect(rows().map((r) => within(r).getByTestId('theme-practice-meta').textContent?.split(' ')[0])).toEqual(['20', '20', '20', '15']);
    // A second split changes nothing: no second toast, so the first Undo is not replaced (verifier S1).
    fireEvent.click(screen.getByTestId('theme-practice-split'));
    expect(mockShowToast).toHaveBeenCalledTimes(1);
    // Undo in the toast puts the minutes back.
    const [, , options] = mockShowToast.mock.calls[0];
    act(() => options.action.onClick());
    expect(total()).toBe('4 drills · 87 / 75 min');
    fireEvent.click(screen.getByTestId('theme-practice-split'));
    fireEvent.click(screen.getByTestId('theme-practice-apply'));
    expect(onApply.mock.calls[0][0].blocks.map((b: { minutes: number }) => b.minutes)).toEqual([20, 20, 20, 15]);
  });

  it('a longer practice pre-ticks again until the coach touches the list', () => {
    render(<ThemePracticeSheet sessions={[]} drills={lib} starterDrills={starters} initialTheme="Passing" initialMinutes={30} onApply={jest.fn()} onClose={jest.fn()} />);
    expect(total()).toBe('2 drills · 24 / 30 min');
    fireEvent.click(screen.getByTestId('theme-practice-minutes-more'));
    fireEvent.click(screen.getByTestId('theme-practice-minutes-more'));
    expect(total()).toBe('3 drills · 36 / 40 min');
    fireEvent.click(within(rowOf('pass')).getByTestId('theme-practice-tick'));
    fireEvent.click(screen.getByTestId('theme-practice-minutes-more'));
    expect(total()).toMatch(/^2 drills · 24 \/ 45 min$/);
  });

  /** @critical Owner 2026-12-07: harjoitteet already in the practice are shown, never ticked; the rest of the length is filled. */
  it('with harjoitteet already in the practice: "already in the session", the minutes left filled, the footer counts the whole practice', () => {
    const onApply = jest.fn();
    render(
      <ThemePracticeSheet
        sessions={[]}
        drills={lib}
        starterDrills={starters}
        initialTheme="Passing"
        initialMinutes={75}
        inPractice={new Set(['pass2'])}
        usedMinutes={40}
        onApply={onApply}
        onClose={jest.fn()}
      />,
    );
    const inIt = rowOf('pass2');
    expect(inIt).toHaveAttribute('data-in-practice', 'true');
    expect(within(inIt).getByTestId('theme-practice-tick')).toBeDisabled();
    expect(within(inIt).getByTestId('theme-practice-meta')).toHaveTextContent('12 min · already in the practice session');
    // 35 min left: two of 12 fit, the third would overshoot.
    expect(ticks()).toEqual([false, true, true, false]);
    expect(total()).toBe('2 drills · 64 / 75 min');
    // The row in the practice does not toggle.
    fireEvent.click(within(inIt).getByTestId('theme-practice-name'));
    expect(ticks()[0]).toBe(false);
    // Count chips count only the free drills (3) and split what is left (35 -> 10, 10, 15).
    expect(screen.getByTestId('theme-practice-count-4')).toBeDisabled();
    fireEvent.click(screen.getByTestId('theme-practice-count-3'));
    expect(total()).toBe('3 drills · 75 / 75 min');
    fireEvent.click(screen.getByTestId('theme-practice-apply'));
    const { blocks } = onApply.mock.calls[0][0];
    expect(blocks.map((b: { drillId: string }) => b.drillId)).toEqual(['pass', 'pass3', 'starter_pass']);
    expect(blocks.map((b: { minutes: number }) => b.minutes)).toEqual([10, 10, 15]);
  });

  /**
   * r33 T7: the theme pills come first and wrap (the first ones + "Show all (N)"); the chosen one
   * shows on its own line with an x; "Or write your own theme" (e.g. 1v1) replaces the pill.
   * T8: the suggestion pictures use the sharp-picture frame (drill-pic).
   */
  it('theme pills first, the chosen theme on its own line, and typing your own replaces the pill', () => {
    render(<ThemePracticeSheet sessions={history} drills={lib} starterDrills={starters} initialMinutes={75} onApply={jest.fn()} onClose={jest.fn()} />);
    const chips = screen.getByTestId('theme-practice-chips');
    expect(chips.className).toContain('flex-wrap');
    const shown = screen.getAllByTestId('theme-practice-chip').length;
    const all = screen.getByTestId('theme-practice-chips-all');
    expect(all.textContent).toMatch(/\(\d+\)/);
    expect(screen.queryByTestId('theme-practice-chosen')).not.toBeInTheDocument();
    expect(screen.getByTestId('theme-practice-input')).toHaveAttribute('placeholder', 'e.g. 1v1');
    expect(screen.getByText('Or write your own theme')).toBeInTheDocument();

    fireEvent.click(screen.getAllByTestId('theme-practice-chip').find((b) => b.textContent === 'Passing') as HTMLElement);
    expect(screen.getByTestId('theme-practice-chosen')).toHaveTextContent('Chosen theme: Passing');
    expect(screen.getAllByTestId('theme-practice-chip').find((b) => b.textContent === 'Passing')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('theme-practice-input')).toHaveValue('');
    for (const pic of screen.getAllByTestId('theme-practice-thumb')) expect(pic).toHaveClass('drill-pic');

    // Typing your own replaces the pill.
    fireEvent.change(screen.getByTestId('theme-practice-input'), { target: { value: '1v1' } });
    expect(screen.getByTestId('theme-practice-chosen')).toHaveTextContent('Chosen theme: 1v1');
    expect(screen.getAllByTestId('theme-practice-chip').every((b) => b.getAttribute('aria-pressed') !== 'true')).toBe(true);

    // The x clears it.
    fireEvent.click(screen.getByTestId('theme-practice-chosen-clear'));
    expect(screen.queryByTestId('theme-practice-chosen')).not.toBeInTheDocument();
    expect(screen.getByTestId('theme-practice-input')).toHaveValue('');

    fireEvent.click(all);
    expect(screen.getAllByTestId('theme-practice-chip').length).toBeGreaterThan(shown);
    expect(screen.queryByTestId('theme-practice-chips-all')).not.toBeInTheDocument();
  });

  it('with fewer than three matches the rest of the library follows under "Other drills"', () => {
    render(<ThemePracticeSheet sessions={history} drills={own} starterDrills={starters} initialTheme="Shooting" initialMinutes={60} onApply={jest.fn()} onClose={jest.fn()} />);
    expect(within(screen.getByTestId('theme-practice-matching')).getAllByTestId('theme-practice-item').map((r) => r.getAttribute('data-drill-id'))).toEqual(['shoot']);
    const others = screen.getByTestId('theme-practice-others');
    expect(within(others).getByRole('heading')).toHaveTextContent('Other drills');
    expect(within(others).getAllByTestId('theme-practice-item')).toHaveLength(5);

    fireEvent.change(screen.getByTestId('theme-practice-input'), { target: { value: 'Zzz' } });
    expect(screen.getByTestId('theme-practice-no-matches')).toBeInTheDocument();
    expect(within(screen.getByTestId('theme-practice-others')).getAllByTestId('theme-practice-item')).toHaveLength(6);
  });

  /** #31: the theme list starts on the practice's age group; the pre-tick follows a new age. */
  it("starts on the practice's age group: drills for other ages are out; all ages brings them back", () => {
    const aged = [
      drill({ id: 'kids', name: 'Kids passing', category: 'technical', focusTags: ['passing'], ageMin: 6, ageMax: 9, durationMinutes: 15 }),
      drill({ id: 'teens', name: 'Teen passing', category: 'technical', focusTags: ['passing'], ageMin: 13, ageMax: 15, durationMinutes: 15 }),
    ];
    render(
      <ThemePracticeSheet
        sessions={[]}
        drills={aged}
        starterDrills={[]}
        initialTheme="Passing"
        initialMinutes={60}
        practiceAge={{ label: 'U9', range: { min: 8, max: 9 } }}
        onApply={jest.fn()}
        onClose={jest.fn()}
      />,
    );
    expect((screen.getByTestId('theme-practice-age') as HTMLSelectElement).value).toBe('8-9');
    expect(rows().map((r) => r.getAttribute('data-drill-id'))).toEqual(['kids']);
    expect(within(rowOf('kids')).getByTestId('theme-practice-meta').textContent).toContain('6\u2060–\u20609\u00a0yrs');
    expect(ticks()).toEqual([true]);
    fireEvent.change(screen.getByTestId('theme-practice-age'), { target: { value: '' } });
    expect(rows().map((r) => r.getAttribute('data-drill-id'))).toEqual(['kids', 'teens']);
    expect(ticks()).toEqual([true, true]);
    // Only drills for other ages: all of them, with a note.
    fireEvent.change(screen.getByTestId('theme-practice-age'), { target: { value: '10-12' } });
    expect(rows()).toHaveLength(2);
    expect(screen.getByTestId('theme-practice-age-note')).toBeInTheDocument();
  });
});

/** Phase 1 P (owner 2026-12-10): a drill is looked at before it goes in - the ⓘ button or a long press. */
describe('the drill preview sheet (P)', () => {
  const rich = drill({
    id: 'rich',
    name: 'Rich drill',
    category: 'rondo',
    durationMinutes: 15,
    playersMin: 5,
    playersMax: 10,
    ageMin: 9,
    ageMax: 12,
    description: 'Keep the ball.\n\nSwitch after a minute.',
    coachingPoints: ['Open body', 'Pass to the far foot'],
    technicalPoints: ['Inside of the foot'],
    easier: 'A bigger square',
    harder: 'Two touches',
    diagram: { ...drill().diagram!, phases: [{ at: { a1: { x: 30, y: 30 } }, arrows: [] }] },
  });

  it('ⓘ opens the drill big: the picture (phases), minutes / players / ages, the text, the points, Helpota / Vaikeuta; "Add" picks it', () => {
    const onPick = jest.fn();
    const onClose = jest.fn();
    render(<DrillPicker drills={[rich, ...own]} starterDrills={starters} title="Add a drill" onPick={onPick} onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show the drill: Rich drill' }));
    const sheet = screen.getByRole('dialog', { name: 'Rich drill' });
    expect(within(sheet).getByTestId('drill-preview-meta')).toHaveTextContent('Rondo · 15 min · 5–10 pl. · 9');
    expect(within(sheet).getByTestId('phased-diagram')).toBeInTheDocument();
    expect(within(sheet).getByTestId('drill-preview-description').querySelectorAll('p')).toHaveLength(2);
    // O10: Painopisteet under its own heading, Tekninen sisältö as a list of its own; no empty Taktinen.
    expect(within(sheet).getByTestId('drill-preview-points')).toHaveTextContent('Key points');
    expect(within(sheet).getByTestId('drill-preview-points')).toHaveTextContent('Pass to the far foot');
    expect(within(sheet).getByTestId('drill-preview-points-technical')).toHaveTextContent('Technical content');
    expect(within(sheet).getByTestId('drill-preview-points-technical')).toHaveTextContent('Inside of the foot');
    expect(within(sheet).queryByTestId('drill-preview-points-tactical')).not.toBeInTheDocument();
    expect(within(sheet).getByTestId('drill-preview-adaptations')).toHaveTextContent('A bigger square');
    expect(within(sheet).getByTestId('drill-preview-adaptations')).toHaveTextContent('Two touches');
    // Focus goes into the sheet.
    expect(within(sheet).getByTestId('drill-preview-close')).toHaveFocus();
    fireEvent.click(within(sheet).getByTestId('drill-preview-add'));
    expect(onPick).toHaveBeenCalledWith(rich);
    expect(screen.queryByTestId('drill-preview')).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('the X and Escape close only the sheet; the picker stays (one close control, polish #3)', () => {
    const onPick = jest.fn();
    const onClose = jest.fn();
    render(<DrillPicker drills={[rich]} title="Add a drill" onPick={onPick} onClose={onClose} />);
    fireEvent.click(screen.getByTestId('drill-picker-info'));
    // Polish #3: no second "Close" button in the footer.
    expect(screen.queryByTestId('drill-preview-dismiss')).not.toBeInTheDocument();
    expect(within(screen.getByTestId('drill-preview')).getAllByRole('button', { name: 'Close' })).toHaveLength(1);
    fireEvent.click(screen.getByTestId('drill-preview-close'));
    expect(screen.queryByTestId('drill-preview')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('drill-picker-info'));
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(screen.queryByTestId('drill-preview')).not.toBeInTheDocument();
    expect(screen.getByTestId('drill-picker')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(onPick).not.toHaveBeenCalled();
  });

  it('a long press on a row opens the sheet and does not pick; a moving finger (a scroll) does not open it', () => {
    jest.useFakeTimers();
    try {
      const onPick = jest.fn();
      render(<DrillPicker drills={[rich]} title="Add a drill" onPick={onPick} onClose={jest.fn()} />);
      const rowButton = screen.getByRole('button', { name: /^Rich drill/ });
      fireEvent.pointerDown(rowButton, { button: 0, clientX: 50, clientY: 50 });
      fireEvent.pointerMove(rowButton, { clientX: 50, clientY: 90 });
      act(() => {
        jest.advanceTimersByTime(800);
      });
      expect(screen.queryByTestId('drill-preview')).not.toBeInTheDocument();

      fireEvent.pointerDown(rowButton, { button: 0, clientX: 50, clientY: 50 });
      act(() => {
        jest.advanceTimersByTime(500);
      });
      expect(screen.getByTestId('drill-preview')).toBeInTheDocument();
      fireEvent.pointerUp(rowButton);
      fireEvent.click(rowButton);
      expect(onPick).not.toHaveBeenCalled();
      // A plain tap afterwards picks as before.
      fireEvent.click(screen.getByTestId('drill-preview-close'));
      fireEvent.click(rowButton);
      expect(onPick).toHaveBeenCalledWith(rich);
    } finally {
      jest.useRealTimers();
    }
  });

  it('in "Valitse teemaan sopivat": "Add" ticks the drill; one already in the practice cannot be added', () => {
    const lib = [
      drill({ id: 'pass', name: 'Passing square', focusTags: ['passing'], durationMinutes: 10 }),
      drill({ id: 'pass2', name: 'Another pass', focusTags: ['passing'], durationMinutes: 10 }),
    ];
    render(
      <ThemePracticeSheet
        sessions={[]}
        drills={lib}
        starterDrills={[]}
        initialTheme="Passing"
        initialMinutes={10}
        inPractice={new Set(['pass2'])}
        usedMinutes={10}
        onApply={jest.fn()}
        onClose={jest.fn()}
      />,
    );
    const rowOf = (id: string) => screen.getAllByTestId('theme-practice-item').find((r) => r.getAttribute('data-drill-id') === id)!;
    const tick = (id: string) => within(rowOf(id)).getByTestId('theme-practice-tick') as HTMLInputElement;
    expect(tick('pass').checked).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Show the drill: Passing square' }));
    fireEvent.click(screen.getByTestId('drill-preview-add'));
    expect(tick('pass').checked).toBe(true);
    expect(screen.queryByTestId('drill-preview')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show the drill: Another pass' }));
    expect(screen.getByTestId('drill-preview-add')).toBeDisabled();
    expect(screen.getByTestId('drill-preview-add')).toHaveTextContent('Already in the practice session');
  });
});
