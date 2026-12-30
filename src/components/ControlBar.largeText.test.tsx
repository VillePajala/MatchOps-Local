/**
 * Review C2: at 150 % text (root font-size 24px) the control strip must still
 * fit a 360px phone. rem-based sizes grew the 44px buttons to 66px and pushed
 * Taktiikkataulu and Valikko out of the capsule, so every size in the strip is
 * in px: the same strip at any text size.
 * @critical - Valikko is the only way out of the match
 */

jest.mock('@/i18n', () => ({
  __esModule: true,
  default: { isInitialized: true, language: 'en', on: jest.fn(), off: jest.fn(), changeLanguage: jest.fn(() => Promise.resolve()) },
}));
jest.mock('@/utils/storage', () => {
  const actual = jest.requireActual('@/utils/storage');
  return {
    ...actual,
    getStorageJSON: jest.fn(async (_key: string, opts?: { defaultValue?: unknown }) => opts?.defaultValue ?? null),
  };
});

import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import ControlBar from './ControlBar';

const noop = () => {};

const bar = (over: Partial<React.ComponentProps<typeof ControlBar>> = {}) => (
    <ControlBar
      timeElapsedInSeconds={312}
      isTimerRunning={false}
      onToggleLargeTimerOverlay={noop}
      onUndo={noop}
      onRedo={noop}
      canUndo={false}
      canRedo={false}
      onTacticalUndo={noop}
      onTacticalRedo={noop}
      canTacticalUndo={false}
      canTacticalRedo={false}
      onResetField={noop}
      onClearDrawings={noop}
      onAddOpponent={noop}
      isTacticsBoardView={false}
      onToggleTacticsBoard={noop}
      onAddHomeDisc={noop}
      onAddOpponentDisc={noop}
      onPlaceAllPlayers={noop}
      selectedPlayerCount={0}
      isDrawingEnabled={false}
      onToggleDrawingMode={noop}
      onToggleGameStatsModal={noop}
      onQuickSave={noop}
      onOpenGameSettingsModal={noop}
      isGameLoaded={true}
      onOpenPlayerAssessmentModal={noop}
      onGoToStartScreen={noop}
      {...over}
    />
);
const renderBar = (over: Partial<React.ComponentProps<typeof ControlBar>> = {}) => render(bar(over));

/** Tailwind size classes that scale with the root font size (rem). */
const REM_SIZE = /(^|\s)(w|h|min-w|min-h|px|py|gap)-(\d+(\.\d+)?)(\s|$)/;

describe('ControlBar strip at large text (C2)', () => {
  it('sizes the capsule, its buttons and the clock pill in px only', () => {
    renderBar();
    const capsule = screen.getByTestId('control-capsule');
    expect(capsule.className).toContain('h-[56px]');
    expect(capsule.className).not.toMatch(REM_SIZE);

    const buttons = within(capsule).getAllByRole('button');
    // Taktiikkataulu, Muodostelma, the clock, Tyhjennä, Valikko.
    expect(buttons).toHaveLength(5);
    for (const button of buttons) {
      expect(button.className).toContain('h-[44px]');
      expect(button.className).not.toMatch(REM_SIZE);
    }
    const round = buttons.filter((b) => b.getAttribute('data-testid') !== 'control-timer-pill');
    round.forEach((b) => expect(b.className).toContain('w-[44px]'));
    // The pill gives way first on a narrow screen; its clock text is capped in px.
    const pill = screen.getByTestId('control-timer-pill');
    expect(pill.className).toContain('w-[min(120px,calc(100vw-216px))]');
    expect(within(pill).getByTestId('steady-digits').className).toMatch(/text-\[clamp\(\d+px,[\d.]+vw,\d+px\)\]/);
  });
});

/** C1: before kick-off the pill is where the match starts from. */
describe('ControlBar clock pill before kick-off', () => {
  /** @critical the clock never starts from the pill: it only opens the timer view */
  it('says "Start", keeps the pill size and only opens the timer view', () => {
    const open = jest.fn();
    renderBar({ timeElapsedInSeconds: 0, isBeforeKickoff: true, onToggleLargeTimerOverlay: open });
    const pill = screen.getByTestId('control-timer-pill');
    expect(pill).toHaveTextContent('Start');
    expect(pill).not.toHaveTextContent('00:00');
    expect(pill).toHaveClass('h-[44px]', 'w-[min(120px,calc(100vw-216px))]');
    expect(pill.outerHTML).not.toMatch(/\btext-(xs|sm|base|lg|xl|2xl)\b/);
    fireEvent.click(pill);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('is the normal clock once the clock has run, and in a match that is not waiting for a start', () => {
    for (const over of [
      { timeElapsedInSeconds: 1, isTimerRunning: true, isBeforeKickoff: true },
      { timeElapsedInSeconds: 1, isBeforeKickoff: true },
      { timeElapsedInSeconds: 0, isBeforeKickoff: false },
    ]) {
      renderBar(over);
      expect(screen.getByTestId('control-timer-pill')).toHaveTextContent(over.timeElapsedInSeconds ? '00:01' : '00:00');
      expect(screen.getByTestId('control-timer-pill')).not.toHaveTextContent('Start');
      cleanup();
    }
  });

  /** @edge-case ControlBar compares its props itself: the pill must follow this one alone (the timer view opening, a kick-off elsewhere). */
  it('follows isBeforeKickoff when nothing else changes', () => {
    const { rerender } = renderBar({ timeElapsedInSeconds: 0, isBeforeKickoff: true });
    rerender(bar({ timeElapsedInSeconds: 0, isBeforeKickoff: false }));
    expect(screen.getByTestId('control-timer-pill')).toHaveTextContent('00:00');
    rerender(bar({ timeElapsedInSeconds: 0, isBeforeKickoff: true }));
    expect(screen.getByTestId('control-timer-pill')).toHaveTextContent('Start');
  });
});
