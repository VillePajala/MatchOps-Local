/**
 * Review C3: the "By opponent" table stays readable at large text on a
 * narrow phone - the name column keeps its share, the goals column is the
 * one that goes, and the numbers use the table conventions.
 */
import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { HeadToHeadCard } from '../HeadToHeadCard';
import type { HeadToHeadRow } from '@/utils/headToHead';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, fallback?: string, opts?: Record<string, unknown>) =>
      (fallback ?? _key).replace(/\{\{(\w+)\}\}/g, (_m, k: string) => String(opts?.[k] ?? '')),
  }),
}));

const row = (key: string, over: Partial<HeadToHeadRow> = {}): HeadToHeadRow => ({
  key,
  opponent: key,
  gamesPlayed: 2,
  wins: 1,
  ties: 0,
  losses: 1,
  goalsFor: 3,
  goalsAgainst: 4,
  goalDifference: -1,
  ...over,
});

describe('HeadToHeadCard (C3)', () => {
  it('has no games-played column and labels goal difference +/−', () => {
    render(<HeadToHeadCard rows={[row('Rantakylän FC'), row('Pallo-Veikot', { goalDifference: 2 })]} />);
    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent);
    expect(headers).toEqual(['Team', 'W–D–L', 'Goals', '+/−']);
  });

  it('gives the team column its share and lets only the goals column drop on a narrow card', () => {
    render(<HeadToHeadCard rows={[row('a'), row('b')]} />);
    expect(screen.getByRole('columnheader', { name: 'Team' }).className).toContain('w-[44%]');
    expect(screen.getByTestId('head-to-head-goals-col').className).toContain('@max-[15rem]:hidden');
    expect(screen.getByTestId('head-to-head-card').querySelector('.\\@container')).not.toBeNull();
  });

  it('gives long figures more room, taken from the names', () => {
    render(<HeadToHeadCard rows={[row('a', { wins: 24, ties: 12, losses: 0, goalsFor: 120, goalsAgainst: 48 }), row('b')]} />);
    expect(screen.getByRole('columnheader', { name: 'Team' }).className).toContain('w-[36%]');
  });

  it('writes the record and a negative difference with real dashes', () => {
    render(<HeadToHeadCard rows={[row('a'), row('b', { goalDifference: 0 })]} />);
    const r = screen.getByTestId('head-to-head-row-a');
    expect(within(r).getByText('3–4')).toBeInTheDocument();
    expect(r.textContent).toContain('1–0–1');
    expect(r.textContent).toContain('−1');
  });
});
