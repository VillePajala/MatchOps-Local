/** The card over a shared report: the same facts as the text, home team first. */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { CompetitionHero, PlayerHero, ScoreHero, type ScoreHeroGame } from './ReportHero';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (_k: string, fallback: string) => fallback }) }));

const game: ScoreHeroGame = {
  teamName: 'MePa', opponentName: 'FC Koivu', homeOrAway: 'home', homeScore: 3, awayScore: 2, gameDate: '2026-12-12', gameLocation: 'Keskuskenttä',
};
const hero = () => screen.getByTestId('report-hero');

describe('ScoreHero', () => {
  it.each([
    ['a home win', {}, 'MePa3–2FC Koivu12.12.2026 · Keskuskenttä', 's1-hero-win'],
    ['an away loss', { homeOrAway: 'away' as const, homeScore: 4, awayScore: 1 }, 'FC Koivu4–1MePa12.12.2026 · Keskuskenttä', 's1-hero-loss'],
    ['a draw without a place', { awayScore: 3, gameLocation: undefined }, 'MePa3–3FC Koivu12.12.2026', 's1-hero-quiet'],
  ])('%s', (_label, over, text, tone) => {
    render(<ScoreHero game={{ ...game, ...over }} />);
    expect(hero()).toHaveTextContent(text, { normalizeWhitespace: true });
    expect(hero().textContent).toBe(text);
    expect(hero()).toHaveClass(tone);
  });

  it('a level game won on penalties is a win', () => {
    render(<ScoreHero game={{ ...game, awayScore: 3, shootoutKicks: [{ id: 'k', team: 'home', scored: true, order: 1 }] }} />);
    expect(hero()).toHaveClass('s1-hero-win');
  });
});

it('CompetitionHero shows the record only once something is played', () => {
  const { rerender } = render(<CompetitionHero name="Talviturnaus" line="MePa" record={{ wins: 2, draws: 1, losses: 0 }} />);
  expect(screen.getByTestId('report-hero-record')).toHaveTextContent('2–1–0');
  rerender(<CompetitionHero name="Talviturnaus" line="MePa" />);
  expect(screen.queryByTestId('report-hero-record')).not.toBeInTheDocument();
  expect(hero()).toHaveTextContent('Talviturnaus');
});

it('PlayerHero shows the player, the period and the three totals', () => {
  render(<PlayerHero name="Lumi Aalto" period="MePa · All Periods" games={9} goals={4} assists={3} />);
  expect(hero().textContent).toBe('Lumi AaltoMePa · All Periods9Games Played4Goals3Assists');
});
