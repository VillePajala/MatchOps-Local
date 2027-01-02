import React, { createContext, useContext, useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { HiOutlineExclamationCircle, HiOutlineCheckCircle, HiOutlineInformationCircle } from 'react-icons/hi2';

interface ToastAction {
  label: string;
  onClick: () => void;
}

interface Toast {
  id: string;
  message: string;
  type: 'success' | 'error' | 'info';
  action?: ToastAction;
  durationMs: number;
}

interface ToastContextValue {
  /** Shows a toast and returns its id (for dismissToast), or undefined when an identical plain toast is already up. */
  showToast: (
    message: string,
    type?: Toast['type'],
    options?: { action?: ToastAction; durationMs?: number },
  ) => string | undefined;
  /** Takes a toast down at once (e.g. an Undo that belongs to a view that has closed). Unknown ids are ignored. */
  dismissToast: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | undefined>(undefined);

// Global counter to ensure unique IDs across component remounts
let globalToastCounter = 0;

const toastIcon: Record<Toast['type'], React.ReactNode> = {
  error: <HiOutlineExclamationCircle className="h-5 w-5 text-loss flex-shrink-0" />,
  success: <HiOutlineCheckCircle className="h-5 w-5 text-win flex-shrink-0" />,
  info: <HiOutlineInformationCircle className="h-5 w-5 text-ink-2 flex-shrink-0" />,
};

const toastStyle: Record<Toast['type'], string> = {
  error: 'bg-surface-2 shadow-[inset_0_0_0_1px_rgb(255_107_107/0.45),0_16px_32px_-8px_rgb(2_6_23/0.9)]',
  success: 'bg-surface-2 shadow-[inset_0_0_0_1px_rgb(63_224_140/0.4),0_16px_32px_-8px_rgb(2_6_23/0.9)]',
  info: 'bg-surface-2 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.10),0_16px_32px_-8px_rgb(2_6_23/0.9)]',
};

/**
 * How long an error toast stays: at least 6 s, longer for a longer message (about
 * 70 ms a character - a three-line message gets ~8 s), at most 15 s. It can always
 * be closed sooner with its X.
 */
export function errorToastDurationMs(message: string): number {
  return Math.min(15000, Math.max(6000, message.length * 70));
}

/** The fade-out in globals.css (.animate-fade-in-out): it ends as the message goes. */
const TOAST_FADE_OUT_MS = 300;

export const ToastProvider = ({ children }: { children: React.ReactNode }) => {
  const { t } = useTranslation();
  const [toasts, setToasts] = useState<Toast[]>([]);
  const timeoutRefs = useRef<Map<string, NodeJS.Timeout>>(new Map());

  const removeToast = useCallback((id: string) => {
    toastsRef.current = toastsRef.current.filter(toast => toast.id !== id);
    setToasts(prev => prev.filter(toast => toast.id !== id));
    const timeoutId = timeoutRefs.current.get(id);
    if (timeoutId) {
      clearTimeout(timeoutId);
      timeoutRefs.current.delete(id);
    }
  }, []);

  // Ref tracks current toasts synchronously so dedup check doesn't rely on
  // side effects inside setState updaters (which React 19 may defer during batching)
  const toastsRef = useRef<Toast[]>(toasts);
  toastsRef.current = toasts;

  const showToast = useCallback((
    message: string,
    type: Toast['type'] = 'success',
    options?: { action?: ToastAction; durationMs?: number },
  ) => {
    // Deduplicate identical message+type (synchronous ref read). A plain toast is skipped (no
    // repeated read-out of the same words). An action toast REPLACES the visible one: its action
    // belongs to the newer change, so skipping it would lose that Undo (T28: two removals of rows
    // with the same name, "Poistettu: Pelit" twice - the second Kumoa must work).
    const same = toastsRef.current.filter(toast => toast.message === message && toast.type === type);
    if (same.length > 0) {
      if (!options?.action && !same.some(toast => toast.action)) return undefined;
      for (const old of same) {
        const oldTimeout = timeoutRefs.current.get(old.id);
        if (oldTimeout) clearTimeout(oldTimeout);
        timeoutRefs.current.delete(old.id);
      }
      const gone = new Set(same.map(toast => toast.id));
      // Keep the ref in step at once, so a third identical call in the same tick sees the change.
      toastsRef.current = toastsRef.current.filter(toast => !gone.has(toast.id));
      setToasts(prev => prev.filter(toast => !gone.has(toast.id)));
    }

    // Create a robust unique ID: timestamp + global counter + random component
    const id = `toast-${Date.now()}-${++globalToastCounter}-${Math.random().toString(36).substring(2, 11)}`;

    // Auto-dismiss: error toasts display longer, others fade faster (3s); callers can
    // override (e.g. an undo toast that needs time to be tapped). An error stays long
    // enough to be read (r31: a three-line restore error was gone before it was read)
    // and can always be closed with its X.
    const durationMs = options?.durationMs ?? (type === 'error' ? errorToastDurationMs(message) : 3000);

    const toast: Toast = { id, message, type, action: options?.action, durationMs };
    toastsRef.current = [...toastsRef.current, toast];
    setToasts(prev => {
      // Cap at 5 visible toasts to prevent accumulation during rapid errors
      const next = [...prev, toast];
      return next.length > 5 ? next.slice(-5) : next;
    });

    const timeoutId = setTimeout(() => {
      setToasts(prev => {
        const next = prev.filter(toast => toast.id !== id);
        return next.length === prev.length ? prev : next;
      });
      timeoutRefs.current.delete(id);
    }, durationMs);

    timeoutRefs.current.set(id, timeoutId);
    return id;
  }, []);

  // Cleanup timeouts on unmount
  useEffect(() => {
    const timeouts = timeoutRefs.current;
    return () => {
      // Clear all pending timeouts when component unmounts
      timeouts.forEach(timeoutId => {
        clearTimeout(timeoutId);
      });
      timeouts.clear();
    };
  }, []);

  const contextValue = useMemo(() => ({ showToast, dismissToast: removeToast }), [showToast, removeToast]);

  return (
    <ToastContext.Provider value={contextValue}>
      {children}
      {/* pointer-events-none: confirmations are heavy all around the app and
          must never block the controls underneath them (owner round 7). Only
          toasts the user must be able to TAP - errors (dismiss) and action
          toasts (undo) - opt back in below. */}
      {/* Width: as wide as the words, at most 24rem, and never past the
          screen's left edge (the same margin as on the right: 0.5rem on a phone). */}
      <div className="fixed top-[max(1rem,env(safe-area-inset-top))] right-2 sm:right-4 space-y-2 z-[100] max-w-[min(24rem,calc(100vw-1rem))] pointer-events-none" role="log" aria-live="polite" aria-relevant="additions">
        {toasts.map(toast => {
          const interactive = Boolean(toast.action) || toast.type === 'error';
          // Two names and an Undo: a size smaller keeps them on two lines at 360 px.
          const long = Boolean(toast.action) && toast.message.length > 44;
          return (
            <div
              key={toast.id}
              className={`font-ui text-ink ${long ? 'pl-3' : 'pl-4'} py-2 min-h-12 rounded-2xl animate-fade-in-out flex ${toast.action ? 'flex-wrap' : ''} items-center gap-y-1 ${interactive ? 'pointer-events-auto pr-1' : 'pr-4'} ${toast.action ? 'min-w-[min(18.5rem,calc(100vw-1rem))]' : ''} ${toastStyle[toast.type]}`}
              role={toast.type === 'error' ? 'alert' : 'status'}
              style={{ animationDelay: `0ms, ${toast.durationMs - TOAST_FADE_OUT_MS}ms` }}
            >
              {/* One row whenever it can be: a toast lies over the score and the
                  clock (an error's words wrap beside its X). With an action the words and the buttons share the row (the
                  icon gives way), the words wrapping beside the buttons if they must.
                  Only when that would leave them a narrow column (large text) do they
                  take the first row and the buttons wrap under it, right-aligned.
                  (The min width above keeps a SHORT message on one row: shrunk to its
                  words, the toast had no room for the words' 160 px beside the buttons.
                  The words are in px, so their column is too: with large text it must
                  not push the buttons onto a second row.) */}
              <span
                data-testid="toast-body"
                className={`flex min-w-0 flex-1 items-center gap-3 ${toast.action ? 'basis-[160px]' : 'basis-auto'}`}
              >
                {(!toast.action || toast.type === 'error') && toastIcon[toast.type]}
                <span className={`min-w-0 leading-snug ${long ? 'text-[14px]' : 'text-[15px]'}`}>{toast.message}</span>
              </span>
              {interactive && (
                <span className="ml-auto flex flex-shrink-0 items-center">
                  {toast.action && (
                    <button
                      onClick={() => { toast.action!.onClick(); removeToast(toast.id); }}
                      className="inline-flex min-h-11 items-center text-[15px] font-semibold text-action hover:brightness-110 px-1.5 rounded-full hover:bg-white/[0.06] transition-colors flex-shrink-0 whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-action"
                    >
                      {toast.action.label}
                    </button>
                  )}
                  <button onClick={() => removeToast(toast.id)} className="-ml-1 inline-flex h-11 w-11 items-center justify-center rounded-full text-ink-3 hover:text-ink hover:bg-white/[0.06] transition-colors flex-shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-action" aria-label={t('common.dismiss', 'Dismiss')}>
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" /></svg>
                  </button>
                </span>
              )}
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
};

export const useToast = () => {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within ToastProvider');
  }
  return ctx;
};

export default ToastProvider;
