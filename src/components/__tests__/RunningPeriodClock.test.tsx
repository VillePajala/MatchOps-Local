/**
 * Home's clock of a match under way: the match clock runs on while the coach is
 * on Home, so the number there has to run too.
 * @critical
 */
import React from 'react';
import { act, render, screen } from '@testing-library/react';
import type { TFunction } from 'i18next';
import RunningPeriodClock from '../RunningPeriodClock';
import { clearTimerAnchor, writeTimerAnchor } from '@/utils/timerAnchor';

const t = ((_key: string, text: string, vars: Record<string, unknown>) =>
  text.replace(/\{\{(\w+)\}\}/g, (_m, name: string) => String(vars[name]))) as unknown as TFunction;
const game = { id: 'g1', currentPeriod: 1, timeElapsedSeconds: 17, periodEndSeconds: 1500 };
const clock = () => screen.getByTestId('home-period-clock').textContent;
const pass = (seconds: number) => act(() => { jest.advanceTimersByTime(seconds * 1000); });

beforeEach(() => {
  localStorage.clear();
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

describe('RunningPeriodClock', () => {
  it('runs on from where the match clock was left', () => {
    writeTimerAnchor('g1', 20);
    jest.advanceTimersByTime(40_000);
    render(<RunningPeriodClock game={game} t={t} />);
    expect(clock()).toBe('Period 1 · 01:00');
    pass(5);
    expect(clock()).toBe('Period 1 · 01:05');
  });

  it('stands still when the clock is paused, whatever another match does', () => {
    writeTimerAnchor('another', 300);
    render(<RunningPeriodClock game={game} t={t} />);
    pass(30);
    expect(clock()).toBe('Period 1 · 00:17');
  });

  it('stops at the end of the period', () => {
    writeTimerAnchor('g1', 1498);
    render(<RunningPeriodClock game={game} t={t} />);
    pass(60);
    expect(clock()).toBe('Period 1 · 25:00');
  });

  it('is never behind the saved time, and stops when the clock is stopped', () => {
    writeTimerAnchor('g1', 5);
    render(<RunningPeriodClock game={game} t={t} />);
    expect(clock()).toBe('Period 1 · 00:17');
    clearTimerAnchor('g1');
    pass(60);
    expect(clock()).toBe('Period 1 · 00:17');
  });

  it('an old match without a known period end still shows a time', () => {
    writeTimerAnchor('g1', 60);
    render(<RunningPeriodClock game={{ ...game, currentPeriod: undefined, periodEndSeconds: NaN }} t={t} />);
    expect(clock()).toBe('Period 1 · 01:00');
  });

  it('follows another match when the card changes', () => {
    writeTimerAnchor('g2', 90);
    const { rerender } = render(<RunningPeriodClock game={game} t={t} />);
    rerender(<RunningPeriodClock game={{ ...game, id: 'g2' }} t={t} />);
    expect(clock()).toBe('Period 1 · 01:30');
  });

  it('leaves no timer behind', () => {
    const { unmount } = render(<RunningPeriodClock game={game} t={t} />);
    unmount();
    expect(jest.getTimerCount()).toBe(0);
  });
});
