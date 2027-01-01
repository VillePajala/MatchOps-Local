/**
 * @critical - the preview is editable, and a coach's own wording is the one
 * thing in this modal that cannot be regenerated. Rebuilding the text must
 * never take it away without asking.
 */
import React from 'react';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import GameRecapModal from '../GameRecapModal';
import { useModalHardwareBack, __resetModalHardwareBackForTests } from '@/hooks/useModalHardwareBack';
import { AndroidBackHistory } from '../../../tests/utils/androidBackHistory';

const mockShowToast = jest.fn();
jest.mock('@/contexts/ToastProvider', () => ({ useToast: () => ({ showToast: mockShowToast }) }));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (_k: string, fallback?: string) => fallback ?? _k }),
}));
jest.mock('@/utils/logger', () => ({ __esModule: true, default: { warn: jest.fn(), error: jest.fn() } }));

const box = () => screen.getByRole('textbox') as HTMLTextAreaElement;

describe('GameRecapModal', () => {
  it('follows the generated text while the coach has not touched it', () => {
    const { rerender } = render(<GameRecapModal isOpen onClose={jest.fn()} recap="First" />);
    expect(box().value).toBe('First');
    rerender(<GameRecapModal isOpen onClose={jest.fn()} recap="Second" />);
    expect(box().value).toBe('Second');
    expect(screen.queryByTestId('recap-stale')).not.toBeInTheDocument();
  });

  it('keeps an edit when the text is rebuilt, and takes the new one on request', () => {
    const { rerender } = render(<GameRecapModal isOpen onClose={jest.fn()} recap="First" />);
    fireEvent.change(box(), { target: { value: 'My own wording' } });

    // A section was ticked: the generated text changed underneath the edit.
    rerender(<GameRecapModal isOpen onClose={jest.fn()} recap="First and more" />);
    expect(box().value).toBe('My own wording');
    expect(screen.getByTestId('recap-stale')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('recap-apply-generated'));
    expect(box().value).toBe('First and more');
    expect(screen.queryByTestId('recap-stale')).not.toBeInTheDocument();
  });

  /**
   * @critical - the instance outlives one use. An edit kept across a close
   * showed one player's words under another player's name, which is worse than
   * the lost edit the preservation was added to prevent.
   */
  it('starts fresh when it is opened again for a different subject', () => {
    const { rerender } = render(<GameRecapModal isOpen onClose={jest.fn()} recap="Player A" />);
    fireEvent.change(box(), { target: { value: 'A, with my own wording' } });

    // Closed, then the coach looks at another player, then opens it again.
    rerender(<GameRecapModal isOpen={false} onClose={jest.fn()} recap="Player A" />);
    rerender(<GameRecapModal isOpen={false} onClose={jest.fn()} recap="Player B" />);
    rerender(<GameRecapModal isOpen onClose={jest.fn()} recap="Player B" />);

    expect(box().value).toBe('Player B');
    expect(screen.queryByTestId('recap-stale')).not.toBeInTheDocument();
  });

  it('offers the section switches and reports which one was tapped', () => {
    const onToggleSection = jest.fn();
    render(
      <GameRecapModal
        isOpen
        onClose={jest.fn()}
        recap="Text"
        sections={[
          { key: 'totals', label: 'Totals', checked: true },
          { key: 'games', label: 'Every game', checked: false },
        ]}
        onToggleSection={onToggleSection}
      />,
    );
    expect(screen.getByTestId('recap-section-totals')).toBeChecked();
    expect(screen.getByTestId('recap-section-games')).not.toBeChecked();
    fireEvent.click(screen.getByTestId('recap-section-games'));
    expect(onToggleSection).toHaveBeenCalledWith('games');
  });

  it('says what gets copied above the text, in the words of the caller', () => {
    const { rerender } = render(<GameRecapModal isOpen onClose={jest.fn()} recap="Text" />);
    expect(box()).toHaveAccessibleDescription(/Only this text goes into the message/);
    rerender(<GameRecapModal isOpen onClose={jest.fn()} recap="Text" cue="Only this text is copied." />);
    expect(box()).toHaveAccessibleDescription('Only this text is copied.');
  });

  it('shows the card above the text and keeps it out of the message', () => {
    render(<GameRecapModal isOpen onClose={jest.fn()} recap="Text" hero={<p>MePa 3-2 FC Koivu</p>} />);
    const card = screen.getByText('MePa 3-2 FC Koivu');
    expect(card.compareDocumentPosition(box()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(box().value).toBe('Text');
  });

  describe('copy and share', () => {
    const original = { clipboard: navigator.clipboard, share: navigator.share };
    const set = (key: 'clipboard' | 'share', value: unknown) =>
      Object.defineProperty(navigator, key, { value, configurable: true });
    afterEach(() => {
      set('clipboard', original.clipboard);
      set('share', original.share);
      mockShowToast.mockClear();
    });

    it('copies the text as edited and says so', async () => {
      const writeText = jest.fn().mockResolvedValue(undefined);
      set('clipboard', { writeText });
      render(<GameRecapModal isOpen onClose={jest.fn()} recap="Text" />);
      fireEvent.change(box(), { target: { value: 'My text' } });
      await act(async () => { fireEvent.click(screen.getByTestId('recap-copy')); });
      expect(writeText).toHaveBeenCalledWith('My text');
      expect(await screen.findByText('Copied')).toBeInTheDocument();
      expect(mockShowToast).not.toHaveBeenCalled();
    });

    /** @critical - a copy that failed used to look like nothing at all. */
    it('says so when copying fails, and does not claim it was copied', async () => {
      set('clipboard', { writeText: jest.fn().mockRejectedValue(new Error('denied')) });
      render(<GameRecapModal isOpen onClose={jest.fn()} recap="Text" />);
      await act(async () => { fireEvent.click(screen.getByTestId('recap-copy')); });
      await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(expect.stringMatching(/Could not copy/), 'error'));
      expect(screen.queryByText('Copied')).not.toBeInTheDocument();
    });

    it('offers Share only where the phone has a share sheet', () => {
      set('share', undefined);
      const { unmount } = render(<GameRecapModal isOpen onClose={jest.fn()} recap="Text" />);
      expect(screen.queryByRole('button', { name: 'Share' })).not.toBeInTheDocument();
      unmount();
      set('share', jest.fn());
      render(<GameRecapModal isOpen onClose={jest.fn()} recap="Text" />);
      expect(screen.getByRole('button', { name: 'Share' })).toBeInTheDocument();
    });
  });

  /** @critical - a phone shows no X: back must close this view, not the screen behind it. */
  it("the phone's back closes the view and leaves the screen behind open", async () => {
    __resetModalHardwareBackForTests();
    const h = new AndroidBackHistory().install();
    const closeHost = jest.fn();
    const Host = () => {
      const [shown, setShown] = React.useState(false);
      useModalHardwareBack(true, closeHost);
      return (
        <>
          <button type="button" onClick={() => setShown(true)}>Open it</button>
          <GameRecapModal isOpen={shown} onClose={() => setShown(false)} recap="Text" />
        </>
      );
    };
    const { unmount } = render(<Host />);
    await h.tap(screen.getByRole('button', { name: 'Open it' }));
    expect(screen.getByRole('textbox')).toBeInTheDocument();
    await h.userBack();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(closeHost).not.toHaveBeenCalled();
    unmount();
    h.uninstall();
    __resetModalHardwareBackForTests();
  });
});
