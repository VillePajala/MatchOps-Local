/**
 * "Uutta: Treenit" (r25): who gets the intro, and when it shows on Home.
 * The update prompt's side (the intro waits for it to be answered, r30) is in
 * ServiceWorkerRegistration.test.tsx.
 */
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import TreenitIntroSheet, { TREENIT_INTRO_CHECK_MS, useTreenitIntro } from '../TreenitIntroSheet';
import { FEATURE_VIDEOS, featureVideoEmbedUrl } from '@/config/featureVideos';
import {
  TREENIT_INTRO_KEY,
  markTreenitIntroSeen,
  noteLaunchForTreenitIntro,
  readTreenitIntro,
  resetTreenitIntroForTests,
} from '../treenitIntro';

const mockSafe = jest.fn(() => true);
const mockUpdatePrompt = jest.fn(() => false);
jest.mock('@/components/ServiceWorkerRegistration', () => ({
  isSafeToApplyUpdate: () => mockSafe(),
  isUpdatePromptActive: () => mockUpdatePrompt(),
}));

beforeEach(() => {
  localStorage.clear();
  resetTreenitIntroForTests();
  mockSafe.mockReturnValue(true);
  mockUpdatePrompt.mockReturnValue(false);
});

describe('who gets the intro (noteLaunchForTreenitIntro)', () => {
  /** @critical new sign-ups never see it */
  it('a fresh install (no release seen, welcome not passed before this load): never, for good', () => {
    expect(noteLaunchForTreenitIntro(null, false)).toBe(false);
    expect(readTreenitIntro()).toBe('seen');
    // A later launch that looks like an update does not bring it back.
    expect(noteLaunchForTreenitIntro(9, true)).toBe(false);
  });

  /** @critical */
  it('a device that ran an earlier release: due, until answered', () => {
    expect(noteLaunchForTreenitIntro(9, false)).toBe(true);
    expect(readTreenitIntro()).toBe('due');
    expect(noteLaunchForTreenitIntro(10, false)).toBe(true);
    markTreenitIntroSeen();
    expect(readTreenitIntro()).toBe('seen');
    expect(noteLaunchForTreenitIntro(11, false)).toBe(false);
  });

  it('an install from before the release tracking whose coach passed the welcome: due', () => {
    expect(noteLaunchForTreenitIntro(null, true)).toBe(true);
    expect(localStorage.getItem(TREENIT_INTRO_KEY)).toBe('due');
  });
});

function Host({ enabled = true, onOpen = jest.fn() }: { enabled?: boolean; onOpen?: () => void }) {
  const intro = useTreenitIntro(enabled);
  return intro.open ? (
    <TreenitIntroSheet
      onLater={intro.answer}
      onOpen={() => {
        intro.answer();
        onOpen();
      }}
    />
  ) : null;
}

describe('when it shows on Home (useTreenitIntro)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
  const tick = () => act(() => jest.advanceTimersByTime(TREENIT_INTRO_CHECK_MS));

  /** @critical */
  it('shows when due at a calm moment, and "Myöhemmin" puts it away for good', () => {
    localStorage.setItem(TREENIT_INTRO_KEY, 'due');
    const { unmount } = render(<Host />);
    expect(screen.queryByTestId('treenit-intro')).not.toBeInTheDocument();
    tick();
    expect(screen.getByTestId('treenit-intro')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toHaveAccessibleName('Training');
    fireEvent.click(screen.getByTestId('treenit-intro-later'));
    expect(screen.queryByTestId('treenit-intro')).not.toBeInTheDocument();
    expect(localStorage.getItem(TREENIT_INTRO_KEY)).toBe('seen');
    unmount();
    render(<Host />);
    tick();
    expect(screen.queryByTestId('treenit-intro')).not.toBeInTheDocument();
  });

  /** @critical never during a match, over another modal or the update note: it waits */
  it('waits while something else is going on (a match, a dialog, typing)', () => {
    localStorage.setItem(TREENIT_INTRO_KEY, 'due');
    mockSafe.mockReturnValue(false);
    render(<Host />);
    tick();
    tick();
    expect(screen.queryByTestId('treenit-intro')).not.toBeInTheDocument();
    mockSafe.mockReturnValue(true);
    tick();
    expect(screen.getByTestId('treenit-intro')).toBeInTheDocument();
  });

  /** @critical r30: the update prompt is role="status", not a dialog - the intro opened on top of it */
  it('waits while the update prompt waits for an answer', () => {
    localStorage.setItem(TREENIT_INTRO_KEY, 'due');
    mockUpdatePrompt.mockReturnValue(true);
    render(<Host />);
    tick();
    tick();
    expect(screen.queryByTestId('treenit-intro')).not.toBeInTheDocument();
    mockUpdatePrompt.mockReturnValue(false);
    tick();
    expect(screen.getByTestId('treenit-intro')).toBeInTheDocument();
  });

  it('never when not due, or with Treenit off', () => {
    render(<Host />);
    tick();
    expect(screen.queryByTestId('treenit-intro')).not.toBeInTheDocument();
    localStorage.setItem(TREENIT_INTRO_KEY, 'due');
    render(<Host enabled={false} />);
    tick();
    expect(screen.queryByTestId('treenit-intro')).not.toBeInTheDocument();
  });

  it('"Avaa Treenit" opens Treenit and is remembered; X and Escape answer it too', () => {
    localStorage.setItem(TREENIT_INTRO_KEY, 'due');
    const onOpen = jest.fn();
    const first = render(<Host onOpen={onOpen} />);
    tick();
    fireEvent.click(screen.getByTestId('treenit-intro-open'));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(TREENIT_INTRO_KEY)).toBe('seen');
    first.unmount();

    for (const close of [() => fireEvent.click(screen.getByTestId('treenit-intro-close')), () => fireEvent.keyDown(document, { key: 'Escape' })]) {
      localStorage.setItem(TREENIT_INTRO_KEY, 'due');
      resetTreenitIntroForTests();
      const r = render(<Host />);
      tick();
      expect(screen.getByTestId('treenit-intro')).toBeInTheDocument();
      close();
      expect(screen.queryByTestId('treenit-intro')).not.toBeInTheDocument();
      expect(localStorage.getItem(TREENIT_INTRO_KEY)).toBe('seen');
      r.unmount();
    }
  });
});

describe('the sheet', () => {
  it('has the three points, the picture strip and the video link with its length', () => {
    render(<TreenitIntroSheet onOpen={jest.fn()} onLater={jest.fn()} />);
    expect(screen.getByTestId('treenit-intro-points').querySelectorAll('li')).toHaveLength(3);
    expect(screen.getByTestId('treenit-intro-shots').querySelectorAll('img')).toHaveLength(3);
    expect(screen.getByTestId('treenit-intro-games')).toHaveTextContent('planned substitutions show on the pitch');
    const video = screen.getByTestId('treenit-intro-video');
    // The test i18n is English.
    expect(video).toHaveAttribute('href', FEATURE_VIDEOS.treenit.en.url);
    expect(video).not.toHaveAttribute('target'); // r33 T10: plays in the app
    fireEvent.click(video);
    expect(screen.getByTestId('video-player-frame')).toHaveAttribute('src', featureVideoEmbedUrl(FEATURE_VIDEOS.treenit.en));
    expect(video).toHaveTextContent(FEATURE_VIDEOS.treenit.en.length);
  });
});
