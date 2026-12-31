import { finishDone } from './finishDone';

/**
 * C7: the finish screen's "Valmis" saves, closes, goes Home and confirms.
 * It never changes the match status (it has no way to).
 * @critical
 */
describe('finishDone', () => {
  const setup = (saved: boolean) => {
    const calls: string[] = [];
    const deps = {
      save: jest.fn(async () => { calls.push('save'); return saved; }),
      close: jest.fn(() => calls.push('close')),
      goHome: jest.fn(() => calls.push('home')),
      toastSaved: jest.fn(() => calls.push('toast')),
      toastFailed: jest.fn(() => calls.push('failed')),
    };
    return { deps, calls };
  };

  it('saves, then closes, goes Home and says the match is saved', async () => {
    const { deps, calls } = setup(true);
    await finishDone({ ...deps, hasGame: true });
    expect(calls).toEqual(['save', 'close', 'home', 'toast']);
  });

  it('stays on the screen and says so when the save fails', async () => {
    const { deps, calls } = setup(false);
    await finishDone({ ...deps, hasGame: true });
    expect(calls).toEqual(['save', 'failed']);
  });

  it('skips the save when no real game is loaded', async () => {
    const { deps, calls } = setup(true);
    await finishDone({ ...deps, hasGame: false });
    expect(calls).toEqual(['close', 'home', 'toast']);
  });
});
