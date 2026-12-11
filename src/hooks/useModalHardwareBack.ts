/**
 * Hardware-back contract for lifted modals (two-level restructure, modal
 * governance rule): pressing the device/browser back button while lifted
 * modals are open must close ONLY THE TOPMOST one - never exit the app,
 * never close modals underneath.
 *
 * Mechanism (single-sentinel, walkthrough fix W7/W9): the app keeps at most
 * ONE guard history entry, pushed when the registration stack goes 0 -> 1
 * and consumed when it returns to 0. A hardware back consumes the sentinel,
 * closes the topmost registered surface, and RE-PUSHES the sentinel if
 * anything is still open.
 *
 * The previous design paired one history entry with every open modal; a
 * forced close (mutual exclusion, exclusive swaps) or a UI close in the
 * same tick as another open interleaved `history.back()` with `pushState`,
 * which races on Android WebViews and desynchronized the entry count -
 * symptoms: back landing on the wrong surface, then the NEXT back closing
 * the whole app. With a single sentinel the count can never drift by more
 * than the one entry we own.
 *
 * Layered surfaces (Treenit back fix, 2026-12): the sentinel now belongs to the
 * BOTTOM layer only. A surface that registers while another is already open
 * gets its OWN entry, pushed PREEMPTIVELY when it opens (the sub-guard
 * mechanism below), so a back that closes it consumes that entry and leaves
 * everything beneath intact - nothing is re-pushed after a back. The re-push
 * (re-arm) that some Android WebViews silently drop - after which the NEXT back
 * exited the app from a nested sheet - now only runs for the legacy
 * "close() returned true" step, and the app no longer relies on it in Treenit.
 * Closing a layer from its own UI retires its entry with the same deferred,
 * take-over-aware flush as the sub-guards (review 7.7).
 */
import { useEffect, useRef } from 'react';

// close() may return `true` to mean "handled internally, keep me on the
// stack" (e.g. a modal with sub-views: back steps a view instead of
// closing). Any other return (void/false) closes normally. This lets ONE
// entry own a multi-level back without a second, desync-prone entry.
// `guard` is the layer's own preemptive history entry (every layer but the
// bottom one, which owns the sentinel).
type StackEntry = { close: () => void | boolean; guard: SubGuard | null };

type SubGuard = { onPop: () => void; consumed: boolean };

const modalStack: StackEntry[] = [];
let suppressedPops = 0;
let sentinelPushed = false;
let listenerAttached = false;
let handlingHardwareBack = false;

/** True while a popstate-driven close() is executing. ModalProvider's
 *  anti-flash guards check this to NEVER swallow a hardware-back close -
 *  a swallowed close leaves the modal open with its stack entry and
 *  sentinel already consumed, so the next back exits the app underneath
 *  an open modal (deep-review Issue 4). */
export function isHandlingHardwareBack(): boolean {
  return handlingHardwareBack;
}

/** Number of surfaces currently registered with the back contract. Lets the
 *  guided tour offer a "Continue" button that performs a back navigation: with
 *  a surface registered, the back is guaranteed to be consumed by the sentinel
 *  (closing only the topmost surface) and can never navigate the page away.
 *  Callers must mind the BASELINE: the match screen itself holds one
 *  registration (page.tsx's back-to-Home guard), so on that screen a count of
 *  1 means "no modal open" - a back there would exit the match. */
export function liftedSurfaceCount(): number {
  return modalStack.length;
}

function pushSentinel(): void {
  sentinelPushed = true;
  // A sub-guard retired this tick still has its live entry: take it over
  // instead of back()+pushState (review 7.7, see flushHistoryRetires).
  if (takeOverRetiringEntry()) return;
  window.history.pushState({ liftedModal: true }, '');
}

let reArmTimer: ReturnType<typeof setTimeout> | null = null;

function reArmSentinel(): void {
  // Re-arm the guard AFTER the history traversal fully settles - as a MACRO
  // task (setTimeout), not a microtask.
  //
  // Why not synchronous, and why not a microtask: on Android WebViews the
  // popstate handler runs as part of the back-navigation task, and the
  // history stays "mid-traversal" through the end of that task - which
  // includes the microtask checkpoint. A pushState issued synchronously OR
  // in a queueMicrotask is silently dropped there, so no trap entry is
  // created and the NEXT back exits the app (owner-reported twice: planner
  // plan -> manager -> exit, with both the sync and the microtask version).
  // A setTimeout(0) runs in a fresh task after the traversal has committed,
  // where pushState reliably creates the entry - and still fires ~immediately,
  // long before any human's next tap.
  if (reArmTimer !== null) clearTimeout(reArmTimer);
  reArmTimer = setTimeout(() => {
    reArmTimer = null;
    if (modalStack.length > 0 && !sentinelPushed) pushSentinel();
  }, 0);
}

let retireTimer: ReturnType<typeof setTimeout> | null = null;
let sentinelRetirePending = false;

// Sub-guards left via the UI whose history entries are still live, waiting for
// the deferred flush (review 7.7). A sub-guard or the sentinel pushed in the same
// tick takes one of them over instead of calling pushState.
let pendingSubRetires = 0;

// A taken-over entry keeps the state object it was pushed with ({ liftedSubGuard }
// or { liftedModal }). Harmless: the pop handler reads only the in-memory stacks,
// never history.state.
function takeOverRetiringEntry(): boolean {
  if (pendingSubRetires === 0) return false;
  pendingSubRetires -= 1;
  return true;
}

/**
 * Every history entry we retire leaves in ONE deferred step (review 7.7).
 *
 * A modal handing off to another in the same tap (wrap-up -> match details, club
 * stats game log -> match) closed one guard and opened the next in one commit.
 * Retiring synchronously put history.back() and pushState in the same tick - the
 * interleave Android WebViews drop - so history ended one entry short: the second
 * back then left the app. Deferred to a macrotask, a same-commit push takes the
 * live entry over instead, and whatever is still to retire goes in a single
 * traversal (several back() calls in a row would race each other).
 */
function scheduleHistoryFlush(): void {
  if (retireTimer !== null) return;
  retireTimer = setTimeout(flushHistoryRetires, 0);
}

function flushHistoryRetires(): void {
  retireTimer = null;
  let steps = pendingSubRetires;
  pendingSubRetires = 0;
  // Only retire the sentinel if nothing re-registered in the meantime and it is
  // still up (a same-commit reopen/crossing cancels this instead).
  if (sentinelRetirePending) {
    sentinelRetirePending = false;
    if (modalStack.length === 0 && sentinelPushed) {
      sentinelPushed = false;
      steps += 1;
    }
  }
  if (steps === 0) return;
  // One traversal, one popstate - one suppressed pop.
  suppressedPops += 1;
  if (steps === 1) window.history.back();
  else window.history.go(-steps);
}

// Retire the sentinel when the last modal closes via UI - but DEFER it a
// macrotask. On the Start-screen -> Match crossing, the closing modal's cleanup
// and the opening match-view guard's setup land in ONE React commit, and React
// runs cleanup BEFORE setup. A synchronous retire here would fire history.back()
// and then the match guard's pushState in the same tick - the exact back()+
// pushState interleave Android WebViews drop, leaving sentinelPushed=true with
// no real entry (first hardware back then exits the app). Deferring lets the
// same-commit setup cancel this retire (it clears sentinelRetirePending) and
// reuse the still-live sentinel.
function scheduleSentinelRetire(): void {
  sentinelRetirePending = true;
  scheduleHistoryFlush();
}

// --- Preemptive sub-level guards ----------------------------------------
// A modal with internal sub-views (the planner: a plan steps back to its
// manager) needs a hardware back to STEP without closing. Doing that with the
// single sentinel means consuming it and RE-PUSHING it after the popstate - and
// that re-push is silently dropped on some Android WebViews, so the NEXT back
// exits the app (owner-reported repeatedly, with the sync, microtask AND
// macrotask re-arm variants). A sub-guard sidesteps re-arm entirely: the
// sub-view pushes its OWN history entry PREEMPTIVELY (in a normal render task,
// where pushState is reliable), sitting ABOVE the sentinel. A back consumes
// that guard, we step internally, and the sentinel is never touched - so
// nothing has to be re-pushed after a back.
const subGuards: SubGuard[] = [];

function pushSubGuard(onPop: () => void): SubGuard {
  const g: SubGuard = { onPop, consumed: false };
  subGuards.push(g);
  // Same-commit hand-off (one guard closed, this one opened): reuse the live entry.
  if (!takeOverRetiringEntry()) {
    window.history.pushState({ liftedSubGuard: true }, '');
  }
  return g;
}

function removeSubGuard(g: SubGuard): void {
  const i = subGuards.indexOf(g);
  if (i === -1) return; // already consumed by a hardware back - nothing to undo
  subGuards.splice(i, 1);
  // Left via the UI (or a forced state change), not a hardware back: our
  // history entry is still live. Retire it - deferred, so a guard opened in the
  // same commit can take it over (review 7.7).
  pendingSubRetires += 1;
  scheduleHistoryFlush();
}

// Layers whose close() kept them open on a back (legacy "return true" step)
// get their entry back in a fresh macrotask - see reArmSentinel for why not
// sooner. Tracked so a later UI close can cancel it.
const layerReGuardTimers = new Map<StackEntry, ReturnType<typeof setTimeout>>();

/** Give a non-bottom layer its own preemptive history entry. */
function guardLayer(entry: StackEntry): void {
  entry.guard = pushSubGuard(() => popLayer(entry));
}

/** A hardware back consumed this layer's own entry: close only this layer. */
function popLayer(entry: StackEntry): void {
  entry.guard = null;
  const keepOpen = entry.close() === true;
  const index = modalStack.indexOf(entry);
  if (keepOpen) {
    if (index === -1) return;
    const t = setTimeout(() => {
      layerReGuardTimers.delete(entry);
      if (modalStack.includes(entry) && entry.guard === null) guardLayer(entry);
    }, 0);
    layerReGuardTimers.set(entry, t);
    return;
  }
  if (index !== -1) modalStack.splice(index, 1);
  // The bottom layer left via its UI earlier and only this one was left: the
  // sentinel beneath is now orphaned - retire it (deferred, cancellable).
  if (modalStack.length === 0 && sentinelPushed) scheduleSentinelRetire();
}

function handleGlobalPop(): void {
  if (suppressedPops > 0) {
    suppressedPops -= 1;
    return;
  }
  // A real back inside the one-macrotask window before the flush: the entries
  // waiting to retire sit on top, so this back consumed one of them. Count it as
  // retired (nothing to close) instead of retiring one entry too many later.
  if (pendingSubRetires > 0) {
    pendingSubRetires -= 1;
    return;
  }
  // A preemptive sub-guard sits ABOVE the sentinel; a back consumes it first.
  // Step internally and leave the sentinel intact - no re-arm needed.
  if (subGuards.length > 0) {
    const g = subGuards[subGuards.length - 1];
    g.consumed = true;
    subGuards.pop();
    handlingHardwareBack = true;
    try {
      g.onPop();
    } finally {
      handlingHardwareBack = false;
    }
    return;
  }
  if (!sentinelPushed) return; // not our entry - let the navigation happen
  // The browser consumed our sentinel with this back press.
  sentinelPushed = false;
  // Peek, not pop: if close() returns true it handled the back internally
  // (e.g. stepped a sub-view) and stays open - keep its entry so the NEXT
  // back reaches it again instead of falling through to the app.
  const topmost = modalStack[modalStack.length - 1];
  handlingHardwareBack = true;
  let keepOpen = false;
  try {
    keepOpen = topmost?.close() === true;
  } finally {
    handlingHardwareBack = false;
  }
  if (!keepOpen) {
    modalStack.pop();
  }
  // Anything still open (this entry kept by a legacy "return true" step) -
  // re-arm the guard in a fresh macrotask (NOT synchronously - see
  // reArmSentinel). Layers above the bottom never get here: they hold their own
  // entries and are popped through the sub-guard branch above.
  if (modalStack.length > 0) {
    reArmSentinel();
  }
}

/** Test-only: clears module-level stack state between test cases. */
export function __resetModalHardwareBackForTests(): void {
  modalStack.length = 0;
  subGuards.length = 0;
  suppressedPops = 0;
  sentinelPushed = false;
  if (reArmTimer !== null) { clearTimeout(reArmTimer); reArmTimer = null; }
  if (retireTimer !== null) { clearTimeout(retireTimer); retireTimer = null; }
  sentinelRetirePending = false;
  pendingSubRetires = 0;
  layerReGuardTimers.forEach((t) => clearTimeout(t));
  layerReGuardTimers.clear();
}

export function useModalHardwareBack(isOpen: boolean, onClose: () => void | boolean): void {
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!isOpen) return;

    // Attached once, never removed: detaching while a suppressed pop is
    // still in flight would leak the suppression count into the next open.
    if (!listenerAttached) {
      window.addEventListener('popstate', handleGlobalPop);
      listenerAttached = true;
    }

    const entry: StackEntry = { close: () => onCloseRef.current(), guard: null };
    // Cancel a pending sentinel-retire: if a modal closed THIS commit (its
    // cleanup ran first) and set one, this registration reuses the still-live
    // sentinel rather than letting it retire (the Start->Match crossing). Sub-guard
    // retires stay scheduled.
    sentinelRetirePending = false;
    const layered = modalStack.length > 0 && sentinelPushed;
    modalStack.push(entry);
    if (layered) {
      // Opened ON TOP of another surface: its own preemptive entry above the
      // sentinel, so its back never needs a re-push (Treenit back fix).
      guardLayer(entry);
    } else if (!sentinelPushed) {
      pushSentinel();
    }

    return () => {
      const timer = layerReGuardTimers.get(entry);
      if (timer !== undefined) {
        clearTimeout(timer);
        layerReGuardTimers.delete(entry);
      }
      const index = modalStack.indexOf(entry);
      if (index !== -1) {
        // Closed via the surface's own UI (or force-closed by state):
        // remove the registration and retire this layer's own entry (deferred,
        // so a layer opened in the same commit takes it over - review 7.7).
        // Only when NOTHING is left open do we consume the sentinel - and never
        // in the same tick as another surface opening, because that open
        // re-uses the live sentinel.
        modalStack.splice(index, 1);
        if (entry.guard) {
          removeSubGuard(entry.guard);
          entry.guard = null;
        }
        if (modalStack.length === 0 && sentinelPushed) {
          scheduleSentinelRetire();
        }
      }
      // index === -1 means a hardware back press closed this surface - the
      // pop handler already did the bookkeeping.
    };
  }, [isOpen]);
}

/**
 * Sub-level back for a modal that's already registered with
 * useModalHardwareBack. While `active` (e.g. the planner is inside a plan), a
 * hardware back runs `onBack` to step UP one internal level instead of closing
 * the modal; the modal's own sentinel stays intact underneath. Because the
 * guard entry is pushed preemptively here (not re-pushed after a back), it
 * survives on WebViews where re-arm does not.
 */
export function useHardwareBackSubLevel(active: boolean, onBack: () => void): void {
  const onBackRef = useRef(onBack);

  useEffect(() => {
    onBackRef.current = onBack;
  }, [onBack]);

  useEffect(() => {
    if (!active) return;

    // Share the single global listener (attached-once, never removed).
    if (!listenerAttached) {
      window.addEventListener('popstate', handleGlobalPop);
      listenerAttached = true;
    }

    const guard = pushSubGuard(() => onBackRef.current());
    return () => {
      removeSubGuard(guard);
    };
  }, [active]);
}

export default useModalHardwareBack;
