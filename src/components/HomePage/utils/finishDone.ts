/**
 * C7: the finish screen's "Valmis". Lands the latest edits first (the
 * autosave is debounced), then closes the screen, leaves for Home the way the
 * menu's "Koti" does, and confirms. A failed save keeps the coach on the
 * screen with an error, so "saved" is never said when it is not true. The
 * match status is not part of this: finishing the record is not ending a
 * match.
 */
export interface FinishDoneDeps {
  /** A real game is loaded (not the scratch workspace). */
  hasGame: boolean;
  /** Persists the live game; false = nothing was saved. */
  save: () => Promise<boolean>;
  close: () => void;
  goHome: () => void;
  toastSaved: () => void;
  toastFailed: () => void;
}

export async function finishDone(deps: FinishDoneDeps): Promise<void> {
  if (deps.hasGame && !(await deps.save())) {
    deps.toastFailed();
    return;
  }
  deps.close();
  deps.goHome();
  deps.toastSaved();
}
