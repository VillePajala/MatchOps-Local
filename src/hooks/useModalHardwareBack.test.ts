/**
 * Unit suite for the single-sentinel hardware-back stack (deep-review):
 * the invariants live here, independent of any host component.
 */
import React from 'react';
import { renderHook, act, render as rtlRender, screen } from '@testing-library/react';
import {
  useModalHardwareBack,
  useHardwareBackSubLevel,
  useHardwareBackReserve,
  __historyBusyForTests,
  __resetModalHardwareBackForTests,
  __reserveForTests,
  __owedForTests,
  BACK_RESERVE_SIZE,
  isHandlingHardwareBack,
} from './useModalHardwareBack';
import { AndroidBackHistory } from '../../tests/utils/androidBackHistory';

describe('useModalHardwareBack (single sentinel)', () => {
  let pushSpy: jest.SpyInstance;
  let backSpy: jest.SpyInstance;
  let goSpy: jest.SpyInstance;

  beforeEach(() => {
    __resetModalHardwareBackForTests();
    pushSpy = jest.spyOn(window.history, 'pushState').mockImplementation(() => {});
    backSpy = jest.spyOn(window.history, 'back').mockImplementation(() => {});
    goSpy = jest.spyOn(window.history, 'go').mockImplementation(() => {});
  });
  afterEach(() => {
    pushSpy.mockRestore();
    backSpy.mockRestore();
    goSpy.mockRestore();
  });

  const pop = async () => {
    // Dispatch the back, then deterministically flush the macrotask the hook
    // schedules to re-arm the sentinel (setTimeout(0) - runs after the history
    // traversal settles on real WebViews). This awaits the SUT's own timer, not
    // an arbitrary delay.
    await act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate'));
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
  };

  // Flush the macrotask the hook uses to DEFER the sentinel-retire on a UI close
  // (so a same-commit reopen can cancel it - the Start->Match crossing fix).
  const flushRetire = async () => {
    await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 0)); });
  };

  it('a surface opened ON TOP gets its own entry; back closes it with NO re-push', async () => {
    // Treenit back fix: the bottom surface owns the sentinel, every layer above
    // pre-pushes its own entry when it opens. A back consumes the top entry and
    // nothing is pushed after it - the re-push some Android WebViews drop.
    const closeA = jest.fn();
    const closeB = jest.fn();
    const a = renderHook(({ open }) => useModalHardwareBack(open, closeA), { initialProps: { open: true } });
    const b = renderHook(({ open }) => useModalHardwareBack(open, closeB), { initialProps: { open: true } });
    expect(pushSpy).toHaveBeenCalledTimes(2); // sentinel + B's own entry

    await pop(); // consumes B's entry, closes B only
    expect(closeB).toHaveBeenCalledTimes(1);
    expect(closeA).not.toHaveBeenCalled();
    expect(pushSpy).toHaveBeenCalledTimes(2); // nothing re-pushed
    b.rerender({ open: false }); // B unmounts as a result - no history op
    await flushRetire();
    expect(backSpy).not.toHaveBeenCalled();

    await pop(); // the sentinel: closes A
    expect(closeA).toHaveBeenCalledTimes(1);
    expect(pushSpy).toHaveBeenCalledTimes(2);
    a.unmount(); b.unmount();
  });

  it('UI-closing the BOTTOM surface while a layer stays open performs no history operation', async () => {
    const a = renderHook(({ open }) => useModalHardwareBack(open, jest.fn()), { initialProps: { open: true } });
    const closeB = jest.fn();
    const b = renderHook(({ open }) => useModalHardwareBack(open, closeB), { initialProps: { open: true } });
    a.rerender({ open: false }); // close the bottom one via UI
    await flushRetire();
    expect(backSpy).not.toHaveBeenCalled();
    expect(goSpy).not.toHaveBeenCalled();
    expect(pushSpy).toHaveBeenCalledTimes(2);

    await pop(); // B's own entry: closes B, then the orphaned sentinel retires once
    expect(closeB).toHaveBeenCalledTimes(1);
    expect(backSpy).toHaveBeenCalledTimes(1);
    b.unmount();
  });

  it('forced close of the TOPMOST while another remains retires its entry; next back closes the remaining one', async () => {
    const closeA = jest.fn();
    const a = renderHook(({ open }) => useModalHardwareBack(open, closeA), { initialProps: { open: true } });
    const b = renderHook(({ open }) => useModalHardwareBack(open, jest.fn()), { initialProps: { open: true } });
    b.rerender({ open: false }); // forced/UI close of topmost
    await flushRetire();
    expect(backSpy).toHaveBeenCalledTimes(1); // B's entry leaves (suppressed pop)
    await pop(); // that programmatic back's popstate - swallowed
    expect(closeA).not.toHaveBeenCalled();
    await pop();
    expect(closeA).toHaveBeenCalledTimes(1);
    a.unmount();
  });

  it('close() returning true keeps the entry (sub-view back); next back closes it', async () => {
    // Models the planner: first back steps plan -> manager (stay open),
    // second back closes. One entry, no desync, no app exit in between.
    let view = 'plan';
    const closed = jest.fn();
    const a = renderHook(({ open }) => useModalHardwareBack(open, () => {
      if (view !== 'manager') { view = 'manager'; return true; }
      closed();
      return false;
    }), { initialProps: { open: true } });

    await pop(); // plan -> manager, entry kept, sentinel re-armed
    expect(view).toBe('manager');
    expect(closed).not.toHaveBeenCalled();
    expect(pushSpy).toHaveBeenCalledTimes(2); // initial + re-arm

    await pop(); // manager -> close
    expect(closed).toHaveBeenCalledTimes(1);
    a.unmount();
  });

  it('a sub-level guard steps internally FIRST and leaves the sentinel intact (no re-arm)', async () => {
    // Models the planner robustly: entering a plan pushes a PREEMPTIVE guard
    // above the sentinel, so back#1 steps to the manager without consuming the
    // sentinel and without any re-push-after-a-back. back#2 then closes.
    const closeMain = jest.fn();
    const stepped = jest.fn();
    const a = renderHook(({ open }) => useModalHardwareBack(open, closeMain), { initialProps: { open: true } });
    expect(pushSpy).toHaveBeenCalledTimes(1); // sentinel

    const b = renderHook(({ active }) => useHardwareBackSubLevel(active, stepped), { initialProps: { active: true } });
    expect(pushSpy).toHaveBeenCalledTimes(2); // + preemptive sub-guard

    await pop(); // consumes the sub-guard -> step; sentinel untouched, NO re-push
    expect(stepped).toHaveBeenCalledTimes(1);
    expect(closeMain).not.toHaveBeenCalled();
    expect(pushSpy).toHaveBeenCalledTimes(2);

    // The step took us out of the sub-level; that must NOT fire a second back().
    b.rerender({ active: false });
    expect(backSpy).not.toHaveBeenCalled();

    await pop(); // now the sentinel: back#2 closes the main modal
    expect(closeMain).toHaveBeenCalledTimes(1);
    a.unmount();
  });

  it('leaving a sub-level via the UI retires its guard with a suppressed back', async () => {
    const closeMain = jest.fn();
    const a = renderHook(({ open }) => useModalHardwareBack(open, closeMain), { initialProps: { open: true } });
    const b = renderHook(({ active }) => useHardwareBackSubLevel(active, jest.fn()), { initialProps: { active: true } });
    expect(pushSpy).toHaveBeenCalledTimes(2);

    b.rerender({ active: false }); // left the sub-level via UI/state, not a back
    expect(backSpy).not.toHaveBeenCalled(); // deferred a macrotask (review 7.7)
    await flushRetire();
    expect(backSpy).toHaveBeenCalledTimes(1); // guard retired with a suppressed back

    await pop(); // that programmatic back's popstate is swallowed - closes nothing
    expect(closeMain).not.toHaveBeenCalled();
    a.unmount();
  });

  it('nested dialog over a manager: back closes the dialog, the NEXT back reaches the manager (no re-arm)', async () => {
    // Regression for the device bug: a nested dialog wired with the RE-ARM path
    // (useModalHardwareBack) closed on back#1, but its setTimeout re-push failed
    // on Android WebViews, so back#2 fell through and EXITED THE APP instead of
    // closing the manager. A preemptive sub-guard leaves the manager sentinel
    // untouched, so back#2 always reaches it.
    const closeManager = jest.fn();
    const closeDialog = jest.fn();
    const manager = renderHook(({ open }) => useModalHardwareBack(open, closeManager), { initialProps: { open: true } });
    const dialog = renderHook(({ active }) => useHardwareBackSubLevel(active, closeDialog), { initialProps: { active: true } });
    expect(pushSpy).toHaveBeenCalledTimes(2); // manager sentinel + dialog sub-guard

    await pop(); // back#1 -> dialog sub-guard
    expect(closeDialog).toHaveBeenCalledTimes(1);
    expect(closeManager).not.toHaveBeenCalled();
    expect(pushSpy).toHaveBeenCalledTimes(2); // NO re-push - the root cause of the bug
    dialog.rerender({ active: false }); // dialog closed as a result

    await pop(); // back#2 -> manager sentinel, must NOT be lost
    expect(closeManager).toHaveBeenCalledTimes(1);
    manager.unmount();
  });

  it('stacked sub-guards are consumed LIFO: overlay guard first, then plan guard, then close', async () => {
    // Models the planner with an overlay (confirm dialog / sub-sheet) open over
    // a plan: an overlay guard is pushed ABOVE the plan sub-guard. Hardware back
    // cancels the overlay first (leaving the plan guard intact), the next back
    // steps the plan to the manager, the next closes the planner.
    const closeMain = jest.fn();
    const stepPlan = jest.fn();
    const cancelOverlay = jest.fn();
    const a = renderHook(({ open }) => useModalHardwareBack(open, closeMain), { initialProps: { open: true } });
    const plan = renderHook(({ active }) => useHardwareBackSubLevel(active, stepPlan), { initialProps: { active: true } });
    const overlay = renderHook(({ active }) => useHardwareBackSubLevel(active, cancelOverlay), { initialProps: { active: true } });
    expect(pushSpy).toHaveBeenCalledTimes(3); // sentinel + plan guard + overlay guard

    await pop(); // topmost = overlay guard
    expect(cancelOverlay).toHaveBeenCalledTimes(1);
    expect(stepPlan).not.toHaveBeenCalled();
    expect(closeMain).not.toHaveBeenCalled();
    overlay.rerender({ active: false }); // overlay closed as a result

    await pop(); // now the plan guard
    expect(stepPlan).toHaveBeenCalledTimes(1);
    expect(closeMain).not.toHaveBeenCalled();
    plan.rerender({ active: false });

    await pop(); // now the sentinel: closes the planner
    expect(closeMain).toHaveBeenCalledTimes(1);
    a.unmount();
  });

  it('closing the main modal from INSIDE a sub-level balances the counter (no stuck pops)', async () => {
    // Models closing the planner via its X while still inside a plan: the
    // preemptive sub-guard AND the main sentinel both retire in the same
    // cleanup tick - in ONE traversal (go(-2), one popstate; review 7.7), not two
    // racing back()s. The swallowed popstate must leave the suppression counter
    // at ZERO, so a later unrelated back is not silently eaten.
    const closeMain = jest.fn();
    const stepped = jest.fn();
    const planner = renderHook(
      ({ open }) => {
        useModalHardwareBack(open, closeMain);
        useHardwareBackSubLevel(open, stepped); // active while inside a plan
      },
      { initialProps: { open: true } },
    );
    expect(pushSpy).toHaveBeenCalledTimes(2); // sentinel + preemptive sub-guard

    planner.rerender({ open: false }); // close the planner from the sub-level via UI
    await flushRetire(); // both retires are deferred a macrotask
    expect(goSpy).toHaveBeenCalledWith(-2); // sub-guard + sentinel in one traversal
    expect(backSpy).not.toHaveBeenCalled();

    // The one programmatic traversal's popstate is swallowed - neither callback fires.
    await pop();
    expect(stepped).not.toHaveBeenCalled();
    expect(closeMain).not.toHaveBeenCalled();
    planner.unmount();

    // Counter is balanced: a brand-new modal's hardware back closes normally.
    const other = renderHook(({ open }) => useModalHardwareBack(open, closeMain), { initialProps: { open: true } });
    await pop();
    expect(closeMain).toHaveBeenCalledTimes(1);
    other.unmount();
  });

  it('Start->Match crossing: a modal closing WHILE the match guard registers keeps the sentinel (no exit)', async () => {
    // Device bug: creating a game from the Start screen closes the new-game modal
    // AND flips screen start->home (match) in ONE commit. React runs the modal's
    // cleanup before the match guard's setup, so a synchronous retire would fire
    // back()+pushState in the same tick (Android drops the pushState -> next back
    // exits the app). The deferred retire must be CANCELLED by the same-commit
    // match registration, keeping the ONE live sentinel intact.
    const closeModal = jest.fn();
    const goHome = jest.fn();
    // Both hooks in one component; the modal is open, the match guard is not yet.
    const app = renderHook(
      ({ modalOpen, inMatch }) => {
        useModalHardwareBack(modalOpen, closeModal);
        useModalHardwareBack(inMatch, goHome);
      },
      { initialProps: { modalOpen: true, inMatch: false } },
    );
    expect(pushSpy).toHaveBeenCalledTimes(1); // one sentinel

    // The crossing: modal closes and the match guard activates in the SAME commit.
    app.rerender({ modalOpen: false, inMatch: true });
    await flushRetire();
    // No churn: the sentinel was reused, not retired-and-repushed.
    expect(backSpy).not.toHaveBeenCalled();
    expect(pushSpy).toHaveBeenCalledTimes(1); // still the SAME one sentinel

    // The sentinel is live: the first hardware back closes the match (-> Home),
    // it does NOT fall through and exit the app.
    await pop();
    expect(goHome).toHaveBeenCalledTimes(1);
    app.unmount();
  });

  /**
   * Review 7.7 (a): wrap-up -> match details in one tap. One sub-guard closes and
   * the next opens in the same commit; the live entry is handed over - no
   * back()+pushState - so the history keeps exactly the entries in use.
   * @critical
   */
  it('a sub-guard handing off to another in one commit reuses the live entry', async () => {
    const closeMatch = jest.fn();
    const wrapUpBack = jest.fn();
    const detailsBack = jest.fn();
    const match = renderHook(() => useModalHardwareBack(true, closeMatch));
    const modals = renderHook(
      ({ wrapUp }) => {
        useHardwareBackSubLevel(wrapUp, wrapUpBack);
        useHardwareBackSubLevel(!wrapUp, detailsBack);
      },
      { initialProps: { wrapUp: true } },
    );
    expect(pushSpy).toHaveBeenCalledTimes(2); // sentinel + wrap-up guard

    modals.rerender({ wrapUp: false }); // same commit: wrap-up closes, details opens
    await flushRetire();
    expect(pushSpy).toHaveBeenCalledTimes(2); // handed over, not pushed
    expect(backSpy).not.toHaveBeenCalled();
    expect(goSpy).not.toHaveBeenCalled();

    await pop(); // back: closes match details
    expect(detailsBack).toHaveBeenCalledTimes(1);
    expect(closeMatch).not.toHaveBeenCalled();
    await pop(); // next back: the match's own guard (back to Home), not an app exit
    expect(closeMatch).toHaveBeenCalledTimes(1);
    expect(wrapUpBack).not.toHaveBeenCalled();
    modals.unmount();
    match.unmount();
  });

  /**
   * Review 7.7 (b): club stats game log -> match. The club's sub-guard closes while
   * the match screen's guard registers the sentinel in the same commit: the sentinel
   * takes the live entry over.
   * @critical
   */
  it('a sub-guard closing while the sentinel registers hands it the live entry', async () => {
    const closeMatch = jest.fn();
    const clubBack = jest.fn();
    const host = renderHook(
      ({ inMatch }) => {
        useHardwareBackSubLevel(!inMatch, clubBack);
        useModalHardwareBack(inMatch, closeMatch);
      },
      { initialProps: { inMatch: false } },
    );
    expect(pushSpy).toHaveBeenCalledTimes(1); // the club stats guard

    host.rerender({ inMatch: true }); // same commit: guard retires, match registers
    await flushRetire();
    expect(pushSpy).toHaveBeenCalledTimes(1); // sentinel took the live entry
    expect(backSpy).not.toHaveBeenCalled();

    await pop(); // the first back returns to Home - never exits the app
    expect(closeMatch).toHaveBeenCalledTimes(1);
    expect(clubBack).not.toHaveBeenCalled();
    host.unmount();
  });

  it('two guards closing while one opens retire the one surplus entry in a single back', async () => {
    const match = renderHook(() => useModalHardwareBack(true, jest.fn()));
    const guards = renderHook(
      ({ phase }) => {
        useHardwareBackSubLevel(phase === 'two', jest.fn());
        useHardwareBackSubLevel(phase === 'two', jest.fn());
        useHardwareBackSubLevel(phase === 'one', jest.fn());
      },
      { initialProps: { phase: 'two' as 'two' | 'one' } },
    );
    expect(pushSpy).toHaveBeenCalledTimes(3);
    guards.rerender({ phase: 'one' });
    await flushRetire();
    expect(pushSpy).toHaveBeenCalledTimes(3); // the opener took one entry over
    expect(backSpy).toHaveBeenCalledTimes(1); // the surplus one leaves
    expect(goSpy).not.toHaveBeenCalled();
    guards.unmount();
    match.unmount();
  });

  it('a real back inside the deferred window counts as the retire, not one more', async () => {
    const closeMatch = jest.fn();
    const match = renderHook(() => useModalHardwareBack(true, closeMatch));
    const guard = renderHook(({ active }) => useHardwareBackSubLevel(active, jest.fn()), { initialProps: { active: true } });
    guard.rerender({ active: false }); // retire pending
    await act(async () => { window.dispatchEvent(new PopStateEvent('popstate')); }); // the coach's back, same tick
    await flushRetire();
    expect(backSpy).not.toHaveBeenCalled(); // nothing left to retire
    expect(closeMatch).not.toHaveBeenCalled();
    await pop(); // the next back reaches the match guard
    expect(closeMatch).toHaveBeenCalledTimes(1);
    guard.unmount();
    match.unmount();
  });

  it('exposes the hardware-back flag ONLY during a popstate-driven close', async () => {
    let flagDuringClose: boolean | null = null;
    const a = renderHook(({ open }) => useModalHardwareBack(open, () => { flagDuringClose = isHandlingHardwareBack(); }), { initialProps: { open: true } });
    expect(isHandlingHardwareBack()).toBe(false);
    await pop();
    expect(flagDuringClose).toBe(true);
    expect(isHandlingHardwareBack()).toBe(false);
    a.unmount();
  });
});

/**
 * History-entry accounting with a model of the browser history (Treenit back
 * fix). Every layer owns exactly one entry, one back closes exactly one layer,
 * a back NEVER causes a pushState (the re-push some Android WebViews drop), and
 * closing layers from their own UI leaves no stray entries.
 *
 * Note: jsdom cannot reproduce a WebView dropping a pushState; the model instead
 * asserts the property that makes the drop irrelevant - no push after a back.
 */
describe('useModalHardwareBack layered entries (history model)', () => {
  let entries: number; // entries ABOVE the page's own entry
  let exited: boolean;
  let pushSpy: jest.SpyInstance;
  let backSpy: jest.SpyInstance;
  let goSpy: jest.SpyInstance;

  const firePop = () => window.dispatchEvent(new PopStateEvent('popstate'));

  beforeEach(() => {
    __resetModalHardwareBackForTests();
    entries = 0;
    exited = false;
    pushSpy = jest.spyOn(window.history, 'pushState').mockImplementation(() => { entries += 1; });
    // Programmatic traversals land asynchronously, one popstate each.
    backSpy = jest.spyOn(window.history, 'back').mockImplementation(() => {
      entries -= 1;
      setTimeout(firePop, 0);
    });
    goSpy = jest.spyOn(window.history, 'go').mockImplementation((n?: number) => {
      entries += n ?? 0;
      setTimeout(firePop, 0);
    });
  });
  afterEach(() => {
    pushSpy.mockRestore();
    backSpy.mockRestore();
    goSpy.mockRestore();
  });

  const settle = async () => {
    // Two macrotasks: the deferred retire, then its programmatic popstate.
    await act(async () => { await new Promise<void>((r) => setTimeout(r, 0)); });
    await act(async () => { await new Promise<void>((r) => setTimeout(r, 0)); });
  };

  /** The coach presses the device back once. */
  const hardwareBack = async () => {
    if (entries === 0) { exited = true; return; } // the page itself would go
    entries -= 1;
    await act(async () => { firePop(); });
    await settle();
  };

  /** A stack of `n` layers; each layer's close() really closes it (like a modal). */
  function renderLayers(n: number) {
    const closes = Array.from({ length: n }, () => jest.fn());
    let setOpen: (open: boolean[]) => void = () => {};
    const view = renderHook(
      ({ open }) => {
        for (let i = 0; i < n; i += 1) {
          // eslint-disable-next-line react-hooks/rules-of-hooks -- fixed count per render
          useModalHardwareBack(open[i], () => { closes[i](); setOpen(open.map((o, j) => (j === i ? false : o))); });
        }
      },
      { initialProps: { open: Array.from({ length: n }, () => false) } },
    );
    setOpen = (open) => view.rerender({ open });
    return { view, closes, open: (open: boolean[]) => act(() => { setOpen(open); }) };
  }

  /** Open the layers one by one, as the coach would (each opens on top). */
  async function openOneByOne(n: number) {
    const layers = renderLayers(n);
    const state = Array.from({ length: n }, () => false);
    for (let i = 0; i < n; i += 1) {
      state[i] = true;
      await layers.open([...state]);
    }
    return layers;
  }

  it.each([1, 2, 3, 4])('depth %i: one entry per layer, one back = one layer, no push after a back, no exit', async (depth) => {
    const { view, closes } = await openOneByOne(depth);
    expect(entries).toBe(depth);
    const pushesBefore = pushSpy.mock.calls.length;

    for (let k = depth - 1; k >= 0; k -= 1) {
      await hardwareBack();
      // exactly the topmost open layer closed
      expect(closes[k]).toHaveBeenCalledTimes(1);
      for (let j = 0; j < k; j += 1) expect(closes[j]).not.toHaveBeenCalled();
      expect(entries).toBe(k);
      expect(exited).toBe(false);
    }
    expect(pushSpy.mock.calls.length).toBe(pushesBefore); // never re-pushed
    view.unmount();
  });

  it.each([2, 3, 4])('depth %i: closing every layer from its own UI (top down) leaves no stray entries', async (depth) => {
    const { view, open } = await openOneByOne(depth);
    expect(entries).toBe(depth);
    const state = Array.from({ length: depth }, () => true);
    for (let k = depth - 1; k >= 0; k -= 1) {
      state[k] = false;
      await open([...state]);
      await settle();
      expect(entries).toBe(k);
    }
    // A back now belongs to the page, not to a stale entry of ours.
    await hardwareBack();
    expect(exited).toBe(true);
    view.unmount();
  });

  it('closing a middle layer from its UI keeps one entry per remaining layer', async () => {
    const { view, closes, open } = await openOneByOne(3);
    await open([true, false, true]);
    await settle();
    expect(entries).toBe(2);
    await hardwareBack();
    expect(closes[2]).toHaveBeenCalledTimes(1);
    expect(entries).toBe(1);
    await hardwareBack();
    expect(closes[0]).toHaveBeenCalledTimes(1);
    expect(entries).toBe(0);
    expect(exited).toBe(false);
    view.unmount();
  });

  it('a layer swapped for another in one commit hands its entry over (no extra entry)', async () => {
    const { view, closes, open } = renderLayers(3);
    await open([true, false, false]);
    await open([true, true, false]);
    const pushes = pushSpy.mock.calls.length;
    await open([true, false, true]); // same commit: layer 1 closes, layer 2 opens
    await settle();
    expect(pushSpy.mock.calls.length).toBe(pushes); // taken over, not pushed
    expect(backSpy).not.toHaveBeenCalled();
    await settle();
    expect(entries).toBe(2);
    await hardwareBack();
    expect(closes[2]).toHaveBeenCalledTimes(1);
    await hardwareBack();
    expect(closes[0]).toHaveBeenCalledTimes(1);
    expect(entries).toBe(0);
    expect(exited).toBe(false);
    view.unmount();
  });

  it('a nested step (sub-level) on a layer is its own entry too', async () => {
    const { view, closes } = await openOneByOne(2);
    const step = jest.fn();
    const sub = renderHook(({ on }) => useHardwareBackSubLevel(on, step), { initialProps: { on: true } });
    expect(entries).toBe(3);
    await hardwareBack();
    expect(step).toHaveBeenCalledTimes(1);
    sub.rerender({ on: false });
    await settle();
    expect(entries).toBe(2);
    await hardwareBack();
    expect(closes[1]).toHaveBeenCalledTimes(1);
    await hardwareBack();
    expect(closes[0]).toHaveBeenCalledTimes(1);
    expect(exited).toBe(false);
    sub.unmount();
    view.unmount();
  });
});

/**
 * Treenit back guard (2026-12): the spare-entry reserve, on a history that
 * drops pushes made while a back is handled and skips entries pushed with no
 * tap since a back (tests/utils/androidBackHistory).
 */
describe('useModalHardwareBack spare reserve (Treenit)', () => {
  let h: AndroidBackHistory;
  let tapTarget: HTMLButtonElement;

  beforeEach(() => {
    __resetModalHardwareBackForTests();
    h = new AndroidBackHistory().install();
    tapTarget = document.createElement('button');
    document.body.appendChild(tapTarget);
  });
  afterEach(() => {
    tapTarget.remove();
    h.uninstall();
    __resetModalHardwareBackForTests();
  });

  /** A surface that opens a "Discard changes?" step when back is pressed while dirty (the drill editor's shape). */
  function DirtySurface({ onClose }: { onClose: () => void }) {
    useHardwareBackReserve();
    const [asking, setAsking] = React.useState(false);
    useModalHardwareBack(true, () => {
      setAsking(true);
      return true;
    });
    useHardwareBackSubLevel(!asking, () => setAsking(true));
    useHardwareBackSubLevel(asking, () => setAsking(false));
    return React.createElement('div', { 'data-testid': asking ? 'asking' : 'editing', onClick: onClose });
  }

  it('the match side (no reserve scope) pushes no spares on a tap', async () => {
    const view = renderHook(() => useModalHardwareBack(true, jest.fn()));
    await h.tap(tapTarget);
    expect(__reserveForTests()).toBe(0);
    expect(h.depth).toBe(1);
    view.unmount();
  });

  it('a tap tops the spares up; closing the last surface retires them all', async () => {
    const close = jest.fn();
    const view = renderHook(({ open }) => {
      useHardwareBackReserve();
      useModalHardwareBack(open, close);
    }, { initialProps: { open: true } });
    await h.tap(tapTarget);
    expect(__reserveForTests()).toBe(BACK_RESERVE_SIZE);
    expect(h.depth).toBe(1 + BACK_RESERVE_SIZE);
    view.rerender({ open: false });
    await h.settle();
    expect(h.depth).toBe(0);
    view.unmount();
  });

  /** Report over the summary over the list: closing the report by back brings the summary's guard back in the same commit. @critical */
  it('a back that unmounts the last reserve scope and re-arms the page under it keeps the count right', async () => {
    const closed: string[] = [];
    const Report = ({ onClose }: { onClose: () => void }) => {
      useHardwareBackReserve();
      useModalHardwareBack(true, onClose);
      return null;
    };
    const Host = () => {
      const [level, setLevel] = React.useState(0);
      const to = (n: number, name: string) => () => { closed.push(name); setLevel(n); };
      useModalHardwareBack(level > 0, to(0, 'list'));
      useHardwareBackSubLevel(level === 2, to(1, 'summary'));
      return React.createElement('div', null,
        React.createElement('button', { onClick: () => setLevel(level + 1) }, 'deeper'),
        level === 3 ? React.createElement(Report, { onClose: to(2, 'report') }) : null);
    };
    rtlRender(React.createElement(Host));
    for (let i = 0; i < 3; i += 1) await h.tap(screen.getByText('deeper'));
    await h.tap(tapTarget);
    for (let i = 0; i < 3; i += 1) await h.userBack();
    expect(closed).toEqual(['report', 'summary', 'list']);
    expect(h.dropped).toBe(0);
    expect(h.depth).toBe(0);
    expect(h.exited).toBe(false);
    expect(__historyBusyForTests()).toBe(false);
  });

  /** The first reserve surface of the session, opened by a tap AFTER an earlier back. @critical */
  it('a tap clears an earlier back before any reserve surface has been open', async () => {
    const back = jest.fn();
    const first = renderHook(() => useModalHardwareBack(true, back));
    await h.userBack();
    first.unmount();
    await h.tap(tapTarget);
    const report = renderHook(() => {
      useHardwareBackReserve();
      useModalHardwareBack(true, jest.fn());
    });
    expect(__owedForTests()).toBe(0);
    expect(h.depth).toBeGreaterThan(0);
    report.unmount();
    await h.settle();
    expect(h.depth).toBe(0);
  });

  it('a host made of sub-guards only (the planner over Home) gets spares too, and leaves none behind', async () => {
    const view = renderHook(({ open }) => {
      useHardwareBackReserve();
      useHardwareBackSubLevel(open, jest.fn());
    }, { initialProps: { open: true } });
    await h.tap(tapTarget);
    expect(h.depth).toBe(1 + BACK_RESERVE_SIZE);
    view.rerender({ open: false });
    await h.settle();
    expect(h.depth).toBe(0);
    expect(__reserveForTests()).toBe(0);
    view.unmount();
  });

  /** @critical the owner's bug: back asks, back keeps editing, back... the app closed. */
  it('a step opened BY a back takes a spare instead of pushing (nothing dropped, never exits)', async () => {
        rtlRender(React.createElement(DirtySurface, { onClose: jest.fn() }));
    await h.tap(tapTarget);
    for (let i = 0; i < BACK_RESERVE_SIZE; i += 1) {
      await h.userBack();
      expect(h.exited).toBe(false);
      expect(screen.getByTestId(i % 2 === 0 ? 'asking' : 'editing')).toBeInTheDocument();
    }
    expect(h.dropped).toBe(0);
    expect(h.entries.some((e) => e.skippable)).toBe(false);
  });

  it('spares used up: the step is owed and pushed at the next tap - no drift, no over-retire', async () => {
        const view = rtlRender(React.createElement(DirtySurface, { onClose: jest.fn() }));
    await h.tap(tapTarget);
    for (let i = 0; i < BACK_RESERVE_SIZE + 1; i += 1) await h.userBack();
    expect(h.exited).toBe(false);
    expect(h.dropped).toBe(0);
    expect(screen.getByTestId('asking')).toBeInTheDocument();
    // The tap pays the owed entry and refills the spares.
    await h.tap(tapTarget);
    expect(__reserveForTests()).toBe(BACK_RESERVE_SIZE);
    await h.userBack();
    expect(screen.getByTestId('editing')).toBeInTheDocument();
    view.unmount();
    await h.settle();
    expect(h.depth).toBe(0);
  });

  /**
   * @edge-case the reserve's limit: with no tap at all, the sentinel, the step's own entry and the
   * spares carry 2 + BACK_RESERVE_SIZE backs (spares used up, entries owed); the next back has no
   * entry left. Any tap before it pays what is owed and refills the spares.
   */
  it('spares used up and entries owed: 2 + BACK_RESERVE_SIZE backs with no tap stay inside; a tap refills', async () => {
    const view = rtlRender(React.createElement(DirtySurface, { onClose: jest.fn() }));
    await h.tap(tapTarget);
    for (let i = 0; i < BACK_RESERVE_SIZE + 2; i += 1) {
      await h.userBack();
      expect(h.exited).toBe(false);
    }
    expect(__reserveForTests()).toBe(0);
    expect(h.depth).toBe(0);
    expect(h.dropped).toBe(0);
    await h.tap(tapTarget);
    expect(__reserveForTests()).toBe(BACK_RESERVE_SIZE);
    await h.userBack();
    expect(h.exited).toBe(false);
    view.unmount();
    await h.settle();
    expect(h.depth).toBe(0);
  });

  /** @edge-case no navigator.userActivation (Firefox, older Safari): only the time after a back counts as "no tap". */
  it('without userActivation a push before any back is real; after a back it takes a spare', async () => {
    expect((navigator as unknown as { userActivation?: unknown }).userActivation).toBeUndefined();
    const bottom = renderHook(() => {
      useHardwareBackReserve();
      useModalHardwareBack(true, jest.fn());
    });
    await h.tap(tapTarget);
    const depth = h.depth;
    const first = renderHook(() => useModalHardwareBack(true, jest.fn()));
    expect(h.depth).toBe(depth + 1); // a real pushState
    expect(__reserveForTests()).toBe(BACK_RESERVE_SIZE);
    await h.userBack(); // closes `first`; no tap since
    const second = renderHook(() => useModalHardwareBack(true, jest.fn()));
    expect(__reserveForTests()).toBe(BACK_RESERVE_SIZE - 1); // a spare, no push
    second.unmount();
    first.unmount();
    bottom.unmount();
    await h.settle();
    expect(h.exited).toBe(false);
  });

  /** @edge-case a mixed retire: a pushed entry and owed (never pushed) ones go in one flush. */
  it('a mixed retire: closing with a real entry and owed ones traverses only what was pushed', async () => {
    const view = rtlRender(React.createElement(DirtySurface, { onClose: jest.fn() }));
    await h.tap(tapTarget);
    // Spares used up: one real entry left, the asking step's entry owed.
    for (let i = 0; i < BACK_RESERVE_SIZE + 1; i += 1) await h.userBack();
    expect(__reserveForTests()).toBe(0);
    expect(h.depth).toBe(1);
    view.unmount();
    await h.settle();
    expect(h.exited).toBe(false);
    expect(h.depth).toBe(0);
  });

  /** @edge-case the surface and the last reserve scope go together: no spare is left (the unmount retire is a defensive backstop). */
  it('the surface and the last reserve scope going together leave no spare behind', async () => {
    const close = jest.fn();
    const view = renderHook(({ open }) => {
      useHardwareBackReserve();
      useModalHardwareBack(open, close);
    }, { initialProps: { open: true } });
    await h.tap(tapTarget);
    expect(__reserveForTests()).toBe(BACK_RESERVE_SIZE);
    // The surface's registration goes first in its own commit (its retire is pending), then the scope.
    view.rerender({ open: false });
    view.unmount();
    await h.settle();
    expect(__reserveForTests()).toBe(0);
    expect(h.depth).toBe(0);
    expect(h.exited).toBe(false);
  });

  /** @edge-case the last Treenit scope goes while a match-side surface stays open. */
  it('spares left under a match surface: each back still closes the topmost surface, and they go with the last one', async () => {
    const matchClose = jest.fn();
    let matchOpen = true;
    const match = renderHook(() => useModalHardwareBack(matchOpen, matchClose));
    const treenit = renderHook(() => {
      useHardwareBackReserve();
      useModalHardwareBack(true, jest.fn());
    });
    await h.tap(tapTarget);
    expect(__reserveForTests()).toBe(BACK_RESERVE_SIZE);
    treenit.unmount();
    await h.settle();
    // The back closes the match surface (not swallowed by a spare).
    await h.userBack();
    expect(matchClose).toHaveBeenCalledTimes(1);
    matchOpen = false;
    match.rerender();
    await h.settle();
    expect(h.exited).toBe(false);
    expect(h.depth).toBe(0);
    expect(__reserveForTests()).toBe(0);
    match.unmount();
  });

  it('safety net: the bottom surface that keeps itself open on a back re-arms from a spare; the next back closes it, not the app', async () => {
    let keep = true;
    const close = jest.fn(() => keep);
    const view = renderHook(() => {
      useHardwareBackReserve();
      useModalHardwareBack(true, close);
    });
    await h.tap(tapTarget);
    // Back #1: the surface keeps itself open; its re-arm takes a spare.
    await h.userBack();
    expect(close).toHaveBeenCalledTimes(1);
    keep = false;
    await h.userBack();
    expect(h.exited).toBe(false);
    expect(close).toHaveBeenCalledTimes(2);
    expect(h.depth).toBe(0);
    view.unmount();
  });

  it('a surface opened with no tap behind it (an AI draft arriving) takes a spare', async () => {
    const ua = { isActive: true };
    Object.defineProperty(navigator, 'userActivation', { configurable: true, value: ua });
    try {
      const bottom = renderHook(() => {
        useHardwareBackReserve();
        useModalHardwareBack(true, jest.fn());
      });
      await h.tap(tapTarget);
      const before = h.depth;
      ua.isActive = false; // the AI answered long after the tap
      const draft = renderHook(() => useModalHardwareBack(true, jest.fn()));
      expect(h.depth).toBe(before); // no push: a spare became its entry
      expect(__reserveForTests()).toBe(BACK_RESERVE_SIZE - 1);
      draft.unmount();
      bottom.unmount();
      await h.settle();
      expect(h.depth).toBe(0);
    } finally {
      delete (navigator as unknown as { userActivation?: unknown }).userActivation;
    }
  });
  /** Stubs navigator.userActivation for one test; returns the flag object and a restore. */
  const stubActivation = () => {
    const ua = { isActive: true };
    Object.defineProperty(navigator, 'userActivation', { configurable: true, value: ua });
    return { ua, restore: () => { delete (navigator as unknown as { userActivation?: unknown }).userActivation; } };
  };

  /**
   * @edge-case review #1217: a tap that closes a surface retires its entry in the same moment; the
   * tap's top-up must still run once that traversal has landed, not wait for some later tap.
   */
  it('a tap landing during a retire still refills the spares once the traversal has landed', async () => {
    const { ua, restore } = stubActivation();
    try {
      function Host() {
        useHardwareBackReserve();
        useModalHardwareBack(true, jest.fn());
        const [layer, setLayer] = React.useState(false);
        return React.createElement(
          React.Fragment,
          null,
          layer ? React.createElement(Layer) : null,
          React.createElement('button', { 'data-testid': 'open-layer', onClick: () => setLayer(true) }),
          React.createElement('button', { 'data-testid': 'close-layer', onClick: () => setLayer(false) }),
        );
      }
      function Layer() {
        useModalHardwareBack(true, jest.fn());
        return null;
      }
      rtlRender(React.createElement(Host));
      await h.tap(tapTarget);
      expect(__reserveForTests()).toBe(BACK_RESERVE_SIZE);
      // A layer that opens with no tap behind it (its activation has lapsed) takes a spare.
      ua.isActive = false;
      await h.tap(screen.getByTestId('open-layer'));
      expect(__reserveForTests()).toBe(BACK_RESERVE_SIZE - 1);
      // The tap that closes it: its entry retires and, after that, the spare is pushed again.
      ua.isActive = true;
      await h.tap(screen.getByTestId('close-layer'));
      await h.settle();
      expect(__reserveForTests()).toBe(BACK_RESERVE_SIZE);
      expect(h.depth).toBe(1 + BACK_RESERVE_SIZE);
      expect(h.dropped).toBe(0);
    } finally {
      restore();
    }
  });

  /** @edge-case review #1217: untapped opens never pile up owed entries; each close nets its own out. */
  it('many surfaces opening with no tap behind them never owe more than the open layers hold', async () => {
    const { ua, restore } = stubActivation();
    try {
      const bottom = renderHook(() => {
        useHardwareBackReserve();
        useModalHardwareBack(true, jest.fn());
      });
      await h.tap(tapTarget);
      ua.isActive = false;
      for (let i = 0; i < BACK_RESERVE_SIZE + 6; i += 1) {
        const draft = renderHook(() => useModalHardwareBack(true, jest.fn()));
        draft.unmount();
        await h.settle();
      }
      // Two at once past the spares: owed is what they hold now, never the whole history of opens.
      const drafts = Array.from({ length: BACK_RESERVE_SIZE + 2 }, () => renderHook(() => useModalHardwareBack(true, jest.fn())));
      expect(__owedForTests()).toBeLessThanOrEqual(BACK_RESERVE_SIZE + 2);
      drafts.forEach((d) => d.unmount());
      await h.settle();
      expect(__owedForTests()).toBe(0);
      ua.isActive = true;
      await h.tap(tapTarget);
      expect(__reserveForTests()).toBe(BACK_RESERVE_SIZE);
      expect(h.depth).toBe(1 + BACK_RESERVE_SIZE);
      bottom.unmount();
      await h.settle();
      expect(h.depth).toBe(0);
      expect(h.exited).toBe(false);
    } finally {
      restore();
    }
  });

  /** @edge-case review #1217: nothing left open means nothing can be owed; a later surface starts clean. */
  it('owed entries are cleared once every surface has gone', async () => {
    const view = rtlRender(React.createElement(DirtySurface, { onClose: jest.fn() }));
    await h.tap(tapTarget);
    // Spares used up and the asking step owed.
    for (let i = 0; i < BACK_RESERVE_SIZE + 2; i += 1) await h.userBack();
    expect(__owedForTests()).toBeGreaterThan(0);
    view.unmount();
    await h.settle();
    expect(__owedForTests()).toBe(0);
    expect(h.exited).toBe(false);
    // A new surface pushes its own entry and gets a full reserve on the first tap.
    const next = renderHook(() => {
      useHardwareBackReserve();
      useModalHardwareBack(true, jest.fn());
    });
    await h.tap(tapTarget);
    expect(h.depth).toBe(1 + BACK_RESERVE_SIZE);
    next.unmount();
    await h.settle();
    expect(h.depth).toBe(0);
  });

  /**
   * @edge-case earlier review (#1215): a layer that keeps itself open on a back gets its entry back
   * a macrotask later. A second back inside that gap must step the same layer again - never close
   * the surface beneath or leave the app.
   */
  it('two backs in one tick on a layer that keeps itself open step that layer twice', async () => {
    const bottomClose = jest.fn();
    const layerClose = jest.fn(() => true);
    const bottom = renderHook(() => {
      useHardwareBackReserve();
      useModalHardwareBack(true, bottomClose);
    });
    const layer = renderHook(() => useModalHardwareBack(true, layerClose));
    await h.tap(tapTarget);
    await h.userBack({ settle: false });
    await h.userBack({ settle: false });
    await h.settle();
    expect(h.exited).toBe(false);
    expect(layerClose).toHaveBeenCalledTimes(2);
    expect(bottomClose).not.toHaveBeenCalled();
    // The layer still has a back of its own afterwards.
    await h.userBack();
    expect(layerClose).toHaveBeenCalledTimes(3);
    expect(bottomClose).not.toHaveBeenCalled();
    layer.unmount();
    bottom.unmount();
    await h.settle();
    expect(h.exited).toBe(false);
    expect(h.depth).toBe(0);
  });
});
