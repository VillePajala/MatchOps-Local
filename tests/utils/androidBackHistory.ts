/**
 * A browser history that behaves like the Android TWA / installed PWA the
 * hardware-back bugs were reported on (Treenit back guard, 2026-12).
 *
 * jsdom's own history never loses an entry, so a test that only dispatches
 * `popstate` cannot see the drift that exits the app on a phone. This model
 * adds the two ways a real device loses one:
 *
 *  - a pushState issued while a back is being handled (the popstate task: the
 *    listener, React's sync re-render and its effects) is silently DROPPED;
 *  - a pushState with no user tap since the last back marks the entry it
 *    leaves SKIPPABLE (Chrome's back-button intervention): the next device
 *    back jumps over it.
 *
 * `userBack()` is the phone's back button: it lands on the nearest entry not
 * marked skippable and fires one popstate - or, with nothing left under the
 * current entry, the app exits (`exited`). `tap()` is a user tap (clears the
 * no-tap state). Programmatic history.back()/go() traverse without skipping
 * and fire popstate in a later task, as browsers do.
 */
import { act, fireEvent } from '@testing-library/react';

interface Entry {
  skippable: boolean;
}

export class AndroidBackHistory {
  entries: Entry[] = [{ skippable: false }];
  index = 0;
  exited = false;
  /** pushState calls the device would have dropped. */
  dropped = 0;
  private inPopTask = false;
  private noTapSinceBack = false;
  private spies: jest.SpyInstance[] = [];
  /** Traversals asked for but not landed yet. */
  private pending = new Set<ReturnType<typeof setTimeout>>();

  install(): this {
    const h = window.history;
    this.spies = [
      jest.spyOn(h, 'pushState').mockImplementation(() => this.push()),
      jest.spyOn(h, 'replaceState').mockImplementation(() => {}),
      jest.spyOn(h, 'back').mockImplementation(() => this.traverse(-1)),
      jest.spyOn(h, 'go').mockImplementation((n?: number) => this.traverse(n ?? 0)),
    ];
    return this;
  }

  /** Also drops a traversal still on its way: it would close a surface of the NEXT test (seen on a slow CI machine). */
  uninstall(): void {
    this.pending.forEach((timer) => clearTimeout(timer));
    this.pending.clear();
    this.spies.forEach((s) => s.mockRestore());
    this.spies = [];
  }

  /** Entries above the page's own (0 = only the page is left). */
  get depth(): number {
    return this.index;
  }

  private push(): void {
    if (this.inPopTask) {
      this.dropped += 1;
      return;
    }
    if (this.noTapSinceBack) this.entries[this.index].skippable = true;
    this.entries.splice(this.index + 1);
    this.entries.push({ skippable: false });
    this.index += 1;
  }

  private traverse(n: number): void {
    const timer = setTimeout(() => {
      this.pending.delete(timer);
      const target = Math.max(0, Math.min(this.entries.length - 1, this.index + n));
      if (target === this.index) return;
      this.index = target;
      window.dispatchEvent(new PopStateEvent('popstate'));
    }, 0);
    this.pending.add(timer);
  }

  /** Lets the app's own macrotasks (deferred retires, top-ups, re-arms) run. */
  async settle(): Promise<void> {
    for (let i = 0; i < 4; i += 1) {
      await act(async () => {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      });
    }
  }

  /**
   * The phone's back button. `settle: false` presses it again before the app's
   * own macrotasks (re-arms, re-guards) have run: two backs in the same tick.
   */
  async userBack({ settle = true }: { settle?: boolean } = {}): Promise<void> {
    if (this.exited) throw new Error('back pressed after the app already exited');
    let target = this.index - 1;
    while (target >= 0 && this.entries[target].skippable) target -= 1;
    if (target < 0) {
      this.exited = true;
      return;
    }
    this.index = target;
    this.noTapSinceBack = true;
    this.inPopTask = true;
    try {
      await act(async () => {
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
    } finally {
      this.inPopTask = false;
    }
    if (settle) await this.settle();
  }

  /** A user tap on `el` (pointerup + click, as on a touch screen). */
  async tap(el: Element): Promise<void> {
    this.noTapSinceBack = false;
    await act(async () => {
      fireEvent.pointerUp(el);
      fireEvent.click(el);
    });
    await this.settle();
  }

  /** Typing into a field (keydown is a user activation too). */
  async type(el: Element, value: string): Promise<void> {
    this.noTapSinceBack = false;
    await act(async () => {
      fireEvent.keyDown(el, { key: 'a' });
      fireEvent.change(el, { target: { value } });
    });
    await this.settle();
  }
}
