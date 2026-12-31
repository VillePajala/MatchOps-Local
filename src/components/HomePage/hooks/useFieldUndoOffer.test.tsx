import { renderHook, act } from '@testing-library/react';
import { useFieldUndoOffer } from './useFieldUndoOffer';
import type { Player, GameEvent } from '@/types';

const p = (id: string, relX: number, relY: number): Player => ({ id, name: id, relX, relY });

describe('useFieldUndoOffer (Kumoa after a substitution)', () => {
  const before = [p('a', 0.5, 0.5), p('b', 0.96, 0.3)];
  const after = [p('a', 0.96, 0.3), p('b', 0.5, 0.5)];
  const noEvents: GameEvent[] = [];

  const setup = () => {
    const showToast = jest.fn((..._args: unknown[]) => 'toast-1');
    const dismissToast = jest.fn();
    const hook = renderHook(
      ({ players, events }: { players: Player[]; events: GameEvent[] }) =>
        useFieldUndoOffer({ playersOnField: players, gameEvents: events, showToast, dismissToast, undoLabel: 'Kumoa' }),
      { initialProps: { players: before, events: noEvents } },
    );
    return { ...hook, showToast, dismissToast };
  };

  /** @critical */
  it('shows the message with a Kumoa action that runs the undo once', () => {
    const { result, rerender, showToast } = setup();
    const undo = jest.fn();
    act(() => result.current.offer({ message: 'Vaihto: b ↔ a', playersAfter: after, undo }));
    rerender({ players: after, events: noEvents });
    expect(showToast).toHaveBeenCalledWith('Vaihto: b ↔ a', 'success', expect.objectContaining({ durationMs: 5000 }));
    const options = showToast.mock.calls[0][2] as { action: { label: string; onClick: () => void } };
    expect(options.action.label).toBe('Kumoa');
    act(() => options.action.onClick());
    act(() => options.action.onClick());
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it('stays while the field is the one the change left (goalie flags or names may differ)', () => {
    const { result, rerender, dismissToast } = setup();
    act(() => result.current.offer({ message: 'm', playersAfter: after, undo: jest.fn() }));
    rerender({ players: after, events: noEvents });
    rerender({ players: after.map((x) => ({ ...x, isGoalie: x.id === 'a' })), events: noEvents });
    expect(dismissToast).not.toHaveBeenCalled();
  });

  /** @critical */
  it('disappears on the next field change, so an old undo never overwrites it', () => {
    const { result, rerender, dismissToast, showToast } = setup();
    const undo = jest.fn();
    act(() => result.current.offer({ message: 'm', playersAfter: after, undo }));
    rerender({ players: after, events: noEvents });
    rerender({ players: [p('a', 0.2, 0.2), p('b', 0.5, 0.5)], events: noEvents });
    expect(dismissToast).toHaveBeenCalledWith('toast-1');
    // A stale tap (toast already leaving) does nothing.
    const options = showToast.mock.calls[0][2] as { action: { onClick: () => void } };
    act(() => options.action.onClick());
    expect(undo).not.toHaveBeenCalled();
  });

  /** From Home the undo had nothing to move, so its toast must not stay up. */
  it('disappears with the match screen', () => {
    const { result, unmount, dismissToast, showToast } = setup();
    const undo = jest.fn();
    act(() => result.current.offer({ message: 'm', playersAfter: after, undo }));
    unmount();
    expect(dismissToast).toHaveBeenCalledWith('toast-1');
    const options = showToast.mock.calls[0][2] as { action: { onClick: () => void } };
    act(() => options.action.onClick());
    expect(undo).not.toHaveBeenCalled();
  });

  it('disappears on the next game event', () => {
    const { result, rerender, dismissToast } = setup();
    act(() => result.current.offer({ message: 'm', playersAfter: after, undo: jest.fn() }));
    rerender({ players: after, events: noEvents });
    rerender({ players: after, events: [{ id: 'e1', type: 'goal', time: 10 } as GameEvent] });
    expect(dismissToast).toHaveBeenCalledWith('toast-1');
  });

  it('a new offer replaces the previous one', () => {
    const { result, rerender, dismissToast } = setup();
    act(() => result.current.offer({ message: 'first', playersAfter: after, undo: jest.fn() }));
    rerender({ players: after, events: noEvents });
    act(() => result.current.offer({ message: 'second', playersAfter: before, undo: jest.fn() }));
    expect(dismissToast).toHaveBeenCalledWith('toast-1');
  });
});
