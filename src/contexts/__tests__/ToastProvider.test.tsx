import React from 'react';
import { render, fireEvent, screen, act } from '@testing-library/react';
import { ToastProvider, useToast, errorToastDurationMs } from '../ToastProvider';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (_key: string, fallback?: string) => fallback ?? _key }),
}));

const TestComponent = () => {
  const { showToast } = useToast();
  return (
    <>
      <button onClick={() => showToast('Saved!', 'success')}>Success</button>
      <button onClick={() => showToast('Error!', 'error')}>Error</button>
    </>
  );
};

/** Helper that exposes showToast with configurable message/type */
const FlexibleTestComponent = ({ onMount }: { onMount: (showToast: (msg: string, type?: 'success' | 'error' | 'info') => void) => void }) => {
  const { showToast } = useToast();
  React.useEffect(() => { onMount(showToast); }, [onMount, showToast]);
  return null;
};

test('showToast displays and hides a toast message', async () => {
  jest.useFakeTimers();
  try {
    render(
      <ToastProvider>
        <TestComponent />
      </ToastProvider>
    );

    fireEvent.click(screen.getByText('Success'));
    expect(screen.getByText('Saved!').closest('[role="status"]')).toHaveClass('bg-surface-2');
    expect(screen.getByText('Saved!').closest('[role="status"]')?.className).toContain('rgb(63_224_140');

    fireEvent.click(screen.getByText('Error'));
    expect(screen.getByText('Error!').closest('[role="alert"]')?.className).toContain('rgb(255_107_107');

    // Success toast disappears after 3s
    act(() => {
      jest.advanceTimersByTime(3000);
    });
    expect(screen.queryByText('Saved!')).not.toBeInTheDocument();

    // Error toast stays longer (at least 6s), still visible at 3s and at 5.9s
    expect(screen.getByText('Error!')).toBeInTheDocument();
    act(() => {
      jest.advanceTimersByTime(2900);
    });
    expect(screen.getByText('Error!')).toBeInTheDocument();

    // ...and disappears at 6s
    act(() => {
      jest.advanceTimersByTime(100);
    });
    expect(screen.queryByText('Error!')).not.toBeInTheDocument();
  } finally {
    jest.useRealTimers();
  }
});

test('deduplicates identical message+type toasts', () => {
  jest.useFakeTimers();
  try {
    let showToastFn!: (msg: string, type?: 'success' | 'error' | 'info') => void;
    const onMount = jest.fn((fn: typeof showToastFn) => { showToastFn = fn; });

    render(
      <ToastProvider>
        <FlexibleTestComponent onMount={onMount} />
      </ToastProvider>
    );

    // Show same toast twice
    act(() => {
      showToastFn('Duplicate message', 'error');
    });
    act(() => {
      showToastFn('Duplicate message', 'error');
    });

    // Only one toast should be visible
    const toasts = screen.getAllByText('Duplicate message');
    expect(toasts).toHaveLength(1);

    // Different type with same message should show separately
    act(() => {
      showToastFn('Duplicate message', 'success');
    });
    const allToasts = screen.getAllByText('Duplicate message');
    expect(allToasts).toHaveLength(2);
  } finally {
    jest.useRealTimers();
  }
});

test('caps visible toasts at 5, dropping oldest', () => {
  jest.useFakeTimers();
  try {
    let showToastFn!: (msg: string, type?: 'success' | 'error' | 'info') => void;
    const onMount = jest.fn((fn: typeof showToastFn) => { showToastFn = fn; });

    render(
      <ToastProvider>
        <FlexibleTestComponent onMount={onMount} />
      </ToastProvider>
    );

    // Show 7 distinct toasts rapidly
    for (let i = 1; i <= 7; i++) {
      act(() => {
        showToastFn(`Toast ${i}`, 'info');
      });
    }

    // Only 5 should be visible (the most recent 5)
    const log = screen.getByRole('log');
    const visibleToasts = log.querySelectorAll('[role="status"]');
    expect(visibleToasts).toHaveLength(5);

    // Oldest 2 should be dropped
    expect(screen.queryByText('Toast 1')).not.toBeInTheDocument();
    expect(screen.queryByText('Toast 2')).not.toBeInTheDocument();

    // Most recent 5 should be visible
    for (let i = 3; i <= 7; i++) {
      expect(screen.getByText(`Toast ${i}`)).toBeInTheDocument();
    }
  } finally {
    jest.useRealTimers();
  }
});

test('dismiss button removes an error toast', () => {
  jest.useFakeTimers();
  try {
    render(
      <ToastProvider>
        <TestComponent />
      </ToastProvider>
    );

    fireEvent.click(screen.getByText('Error'));
    expect(screen.getByText('Error!')).toBeInTheDocument();

    // Click the dismiss button
    const dismissBtn = screen.getByLabelText('Dismiss');
    fireEvent.click(dismissBtn);
    expect(screen.queryByText('Error!')).not.toBeInTheDocument();
  } finally {
    jest.useRealTimers();
  }
});

/**
 * @critical - Owner round 7: confirmations are heavy all around the app and
 * must never block the controls underneath. Success/info toasts are purely
 * visual (taps pass through, no dead dismiss button); only toasts the user
 * must TAP - errors and action toasts - stay interactive.
 */
test('success toasts pass taps through; error and action toasts stay interactive', () => {
  jest.useFakeTimers();
  try {
    render(
      <ToastProvider>
        <TestComponent />
      </ToastProvider>
    );

    fireEvent.click(screen.getByText('Success'));
    fireEvent.click(screen.getByText('Error'));

    // The stack container never captures taps.
    expect(screen.getByRole('log').className).toContain('pointer-events-none');

    // Success: visual only - no pointer opt-in, no dismiss button.
    const successToast = screen.getByText('Saved!').closest('[role="status"]') as HTMLElement;
    expect(successToast.className).not.toContain('pointer-events-auto');
    expect(successToast.querySelector('button')).toBeNull();

    // Error: must be dismissible - opts back into pointer events.
    const errorToast = screen.getByText('Error!').closest('[role="alert"]') as HTMLElement;
    expect(errorToast.className).toContain('pointer-events-auto');
    expect(errorToast.querySelector('button')).not.toBeNull();
  } finally {
    jest.useRealTimers();
  }
});

test('useToast throws when used outside ToastProvider', () => {
  const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
  const BadComponent = () => {
    useToast();
    return null;
  };

  expect(() => render(<BadComponent />)).toThrow('useToast must be used within ToastProvider');
  spy.mockRestore();
});

test('renders an action button that runs its handler and dismisses the toast', () => {
  const onAction = jest.fn();
  const ActionComponent = () => {
    const { showToast } = useToast();
    return (
      <button onClick={() => showToast('Goal logged', 'info', { action: { label: 'Undo', onClick: onAction } })}>
        Log
      </button>
    );
  };
  render(
    <ToastProvider>
      <ActionComponent />
    </ToastProvider>
  );

  fireEvent.click(screen.getByText('Log'));
  const undoBtn = screen.getByText('Undo');
  expect(undoBtn).toBeInTheDocument();

  fireEvent.click(undoBtn);
  expect(onAction).toHaveBeenCalledTimes(1);
  // Acting on the toast dismisses it.
  expect(screen.queryByText('Goal logged')).not.toBeInTheDocument();
});

/**
 * Critical batch: a long undo toast ("Vaihto tehty: <6 names> kentälle · Kumoa")
 * became a narrow column at 150 % text. The words are one wrap
 * item and the buttons another, so the buttons drop under a long message
 * instead of squeezing it; the toast never runs past the screen's left edge.
 */
test('an action toast keeps its words and its buttons as separate wrap items', () => {
  const ActionComponent = () => {
    const { showToast } = useToast();
    return (
      <button onClick={() => showToast('Sub made: Niilo, Leevi, Veeti, Otso, Aatos and Toivo on', 'success', { action: { label: 'Undo', onClick: jest.fn() } })}>
        Sub
      </button>
    );
  };
  render(
    <ToastProvider>
      <ActionComponent />
    </ToastProvider>
  );
  fireEvent.click(screen.getByText('Sub'));
  const toast = screen.getByText(/^Sub made:/).closest('[role="status"]') as HTMLElement;
  expect(toast).toHaveClass('flex-wrap');
  const body = screen.getByTestId('toast-body');
  expect(body).toHaveTextContent(/^Sub made:/);
  expect(body).toHaveClass('flex-1', 'min-w-0');
  // Two long names and the undo stay on two lines at 360 px.
  // In px, both the words and the room kept for them: with 150 % text the
  // toast must not grow taller or drop its buttons to a second row.
  expect(body.querySelector('span')).toHaveClass('text-[14px]');
  expect(body).toHaveClass('basis-[160px]');
  // r4: one row when it fits - the icon gives its place to the words.
  expect(body.querySelector('svg')).toBeNull();
  const undo = screen.getByText('Undo');
  expect(body).not.toContainElement(undo);
  expect(body).not.toContainElement(screen.getByLabelText('Dismiss'));
  // The buttons travel together and stay right-aligned when they wrap.
  expect(undo.parentElement).toContainElement(screen.getByLabelText('Dismiss'));
  expect(undo.parentElement).toHaveClass('ml-auto');
  expect(screen.getByRole('log').className).toContain('calc(100vw-1rem)');
});

/** "Vaihto: Touko ↔ Aino" with its undo fits one row at 360 px: the toast is not shrunk to its words. */
test('a short action toast keeps room for its words and buttons on one row', () => {
  let show!: ReturnType<typeof useToast>['showToast'];
  const Grab = () => {
    const { showToast } = useToast();
    React.useEffect(() => { show = showToast; }, [showToast]);
    return null;
  };
  render(
    <ToastProvider>
      <Grab />
    </ToastProvider>
  );
  act(() => { show('Vaihto: Touko ↔ Aino', 'success', { action: { label: 'Kumoa', onClick: jest.fn() } }); });
  const body = screen.getByTestId('toast-body');
  expect(body.parentElement!.className).toContain('min-w-[min(18.5rem,calc(100vw-1rem))]');
  expect(body).toHaveClass('basis-[160px]');
  expect(body.querySelector('span')).toHaveClass('text-[15px]');
  // Nothing to undo: only as wide as its words.
  act(() => { show('Tallennettu', 'success'); });
  expect(screen.getByText('Tallennettu').closest('[role="status"]')!.className).not.toContain('min-w-');
});

/**
 * r31: a three-line restore error was gone before it could be read. Error toasts stay
 * long enough for their text (6-15 s) and can be closed with their X sooner.
 */
test('error toasts stay longer for longer messages, within 6-15 s', () => {
  expect(errorToastDurationMs('Error!')).toBe(6000);
  const restoreError =
    'Varmuuskopiota ei palautettu: tiedosto on vioittunut tai väärässä muodossa. Tietojasi ei muutettu.';
  expect(errorToastDurationMs(restoreError)).toBeGreaterThanOrEqual(6000);
  expect(errorToastDurationMs(restoreError)).toBe(restoreError.length * 70);
  expect(errorToastDurationMs('x'.repeat(1000))).toBe(15000);
});

test('a long error toast is still visible after the old 5 s', () => {
  jest.useFakeTimers();
  try {
    const long = 'The backup could not be restored: the file is damaged or in the wrong format. Your data was not changed.';
    let show!: (msg: string, type?: 'success' | 'error' | 'info') => void;
    render(
      <ToastProvider>
        <FlexibleTestComponent onMount={(fn) => { show = fn; }} />
      </ToastProvider>
    );
    act(() => { show(long, 'error'); });
    act(() => { jest.advanceTimersByTime(7000); });
    expect(screen.getByText(long)).toBeInTheDocument();
    act(() => { jest.advanceTimersByTime(errorToastDurationMs(long) - 7000); });
    expect(screen.queryByText(long)).not.toBeInTheDocument();
  } finally {
    jest.useRealTimers();
  }
});

/**
 * T28 "D": two removals that read the same ("Poistettu: Pelit" twice) each offer Kumoa. The second
 * toast replaces the first instead of being dropped, so its Undo is the one that runs.
 * @critical
 */
test('an identical action toast replaces the visible one, so the newer Undo is kept', () => {
  jest.useFakeTimers();
  try {
    const first = jest.fn();
    const second = jest.fn();
    let show!: ReturnType<typeof useToast>['showToast'];
    const Grab = () => {
      const { showToast } = useToast();
      React.useEffect(() => { show = showToast; }, [showToast]);
      return null;
    };
    render(
      <ToastProvider>
        <Grab />
      </ToastProvider>
    );
    act(() => { show('Poistettu: Pelit', 'info', { action: { label: 'Kumoa', onClick: first }, durationMs: 6000 }); });
    act(() => { jest.advanceTimersByTime(4000); });
    act(() => { show('Poistettu: Pelit', 'info', { action: { label: 'Kumoa', onClick: second }, durationMs: 6000 }); });
    expect(screen.getAllByText('Poistettu: Pelit')).toHaveLength(1);
    // The first toast's timer is gone: the new one stays its full time.
    act(() => { jest.advanceTimersByTime(3000); });
    expect(screen.getByText('Poistettu: Pelit')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Kumoa'));
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    expect(screen.queryByText('Poistettu: Pelit')).not.toBeInTheDocument();
    // Plain duplicates are still skipped (no repeated read-out), and calls in one tick replace too.
    act(() => {
      show('Tallennettu', 'success');
      show('Tallennettu', 'success');
      show('Kumottava', 'info', { action: { label: 'A', onClick: first } });
      show('Kumottava', 'info', { action: { label: 'B', onClick: second } });
    });
    expect(screen.getAllByText('Tallennettu')).toHaveLength(1);
    expect(screen.getAllByText('Kumottava')).toHaveLength(1);
    expect(screen.getByText('B')).toBeInTheDocument();
  } finally {
    jest.useRealTimers();
  }
});

/** Verifier S2: showToast returns the id; dismissToast takes that toast down at once (and ignores unknown ids). */
test('dismissToast takes a shown toast down by its id', () => {
  let api!: ReturnType<typeof useToast>;
  const Grab = () => {
    const value = useToast();
    React.useEffect(() => { api = value; }, [value]);
    return null;
  };
  render(
    <ToastProvider>
      <Grab />
    </ToastProvider>
  );
  let id: string | undefined;
  act(() => { id = api.showToast('Poistettu: Rondo', 'info', { action: { label: 'Kumoa', onClick: jest.fn() } }); });
  act(() => { api.showToast('Tallennettu', 'success'); });
  expect(typeof id).toBe('string');
  act(() => { api.showToast('Tallennettu', 'success'); });
  act(() => { api.dismissToast(id!); api.dismissToast('no-such-toast'); });
  expect(screen.queryByText('Poistettu: Rondo')).not.toBeInTheDocument();
  expect(screen.getByText('Tallennettu')).toBeInTheDocument();
  // The same words can show again at once (the dedupe sees the dismissal).
  act(() => { api.showToast('Poistettu: Rondo', 'info'); });
  expect(screen.getByText('Poistettu: Rondo')).toBeInTheDocument();
});
