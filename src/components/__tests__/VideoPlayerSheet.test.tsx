/**
 * r33 T10: the how-to videos play inside the app - a black full-screen view with YouTube's
 * privacy-enhanced player. Offline it says so instead of showing a broken frame; ✕ and Escape
 * return to where the coach was.
 */
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import VideoPlayerSheet from '../VideoPlayerSheet';
import { FEATURE_VIDEOS, featureVideoEmbedUrl } from '@/config/featureVideos';
import { __resetModalHardwareBackForTests } from '@/hooks/useModalHardwareBack';

const setOnline = (value: boolean) => Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => value });

describe('VideoPlayerSheet', () => {
  afterEach(() => {
    setOnline(true);
    __resetModalHardwareBackForTests();
  });

  it('plays the embed at once, full screen; ✕ closes', () => {
    const onClose = jest.fn();
    render(<VideoPlayerSheet id="treenit" onClose={onClose} />);
    const frame = screen.getByTestId('video-player-frame');
    // The test i18n is English.
    expect(frame).toHaveAttribute('src', featureVideoEmbedUrl(FEATURE_VIDEOS.treenit.en));
    expect(frame.getAttribute('allow')).toContain('autoplay');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('video-player-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Escape closes it, and only it (not the view under it)', () => {
    const onClose = jest.fn();
    const under = jest.fn();
    document.addEventListener('keydown', under);
    render(<VideoPlayerSheet id="drawDrill" onClose={onClose} />);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(under).not.toHaveBeenCalled();
    document.removeEventListener('keydown', under);
  });

  it('offline: says the video needs a connection, no frame; back online it plays', () => {
    setOnline(false);
    render(<VideoPlayerSheet id="treenit" onClose={jest.fn()} />);
    expect(screen.getByTestId('video-player-offline')).toBeInTheDocument();
    expect(screen.queryByTestId('video-player-frame')).not.toBeInTheDocument();
    setOnline(true);
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(screen.getByTestId('video-player-frame')).toBeInTheDocument();
  });
});
