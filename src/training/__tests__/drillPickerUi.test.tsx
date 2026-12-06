import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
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

const own: Drill[] = [
  drill({ id: 'pass', name: 'Passing square', category: 'technical', focusTags: ['passing'], playersMin: 4, playersMax: 12 }),
  drill({ id: 'shoot', name: 'Shooting lane', category: 'finishing', focusTags: ['shooting'], playersMin: 4, playersMax: 8 }),
  drill({ id: 'game', name: 'Final game', category: 'game', playersMin: 8, playersMax: 20 }),
  drill({ id: 'fresh', name: 'Brand new', category: 'technical', focusTags: ['dribbling'] }),
];
const starters: Drill[] = [
  drill({ id: 'starter_warm', name: 'Gate tag', category: 'warmup', focusTags: ['warmup'], source: 'starter', ageGroups: ['9-11'] }),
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
});

describe('ThemePracticeSheet (#15)', () => {
  /** @critical Choose a theme -> a full set summing to the length; swap one; use them. */
  it('suggests a warm-up, theme drills and a final game that fill the length; swap and apply', () => {
    const lib = [
      ...own,
      drill({ id: 'pass2', name: 'Pass and move', category: 'rondo', focusTags: ['passing'] }),
      drill({ id: 'pass3', name: 'Wall passes', category: 'technical', focusTags: ['passing'] }),
    ];
    const onApply = jest.fn();
    render(<ThemePracticeSheet sessions={history} drills={lib} starterDrills={starters} initialMinutes={75} onApply={onApply} onClose={jest.fn()} />);
    expect(screen.getByTestId('theme-practice-hint')).toBeInTheDocument();
    expect(screen.getByTestId('theme-practice-apply')).toBeDisabled();

    fireEvent.click(screen.getAllByTestId('theme-practice-chip').find((b) => b.textContent === 'Passing') as HTMLElement);
    const items = screen.getAllByTestId('theme-practice-item');
    expect(items.map((x) => x.getAttribute('data-slot'))).toEqual(['warmup', 'main', 'main', 'main', 'final']);
    expect(screen.getByTestId('theme-practice-total')).toHaveTextContent('75 / 75 min');

    const before = screen.getAllByTestId('theme-practice-name')[1].textContent;
    fireEvent.click(screen.getAllByTestId('theme-practice-swap')[1]);
    const after = screen.getAllByTestId('theme-practice-name')[1].textContent;
    expect(after).not.toBe(before);
    expect(screen.getByTestId('theme-practice-total')).toHaveTextContent('75 / 75 min');

    fireEvent.click(screen.getByTestId('theme-practice-apply'));
    const { theme, minutes, blocks } = onApply.mock.calls[0][0];
    expect(theme).toBe('Passing');
    expect(minutes).toBe(75);
    expect(blocks).toHaveLength(5);
    expect(blocks.reduce((s: number, b: { minutes: number }) => s + b.minutes, 0)).toBe(75);
    expect(blocks.map((b: { title: string }) => b.title)).toContain(after);
  });

  it('a longer or shorter practice re-suggests and still sums', () => {
    render(<ThemePracticeSheet sessions={[]} drills={own} starterDrills={starters} initialTheme="Passing" initialMinutes={60} onApply={jest.fn()} onClose={jest.fn()} />);
    expect(screen.getByTestId('theme-practice-total')).toHaveTextContent('60 / 60 min');
    fireEvent.click(screen.getByTestId('theme-practice-minutes-more'));
    expect(screen.getByTestId('theme-practice-total')).toHaveTextContent('65 / 65 min');
  });
});
