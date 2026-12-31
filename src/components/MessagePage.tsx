import type { ReactNode } from 'react';

/**
 * A full page that says one thing: something stopped the coach, or the app is
 * about to reload. One layout for all of them, that of the "connection timed
 * out" page (page.tsx): wordmark, title, text, then full-width buttons (add
 * `messageButtonClass` to the button style) or a `MessageSpinner`.
 *
 * Two pages have to draw the same layout themselves, because they must work
 * without the app's files: app/global-error.tsx and public/offline.html.
 *
 * Keep it plain - no hooks, no context, no texts of its own: ErrorBoundary shows
 * it after a crash.
 */
interface MessagePageProps {
  title: ReactNode;
  /** The text under the title. */
  children?: ReactNode;
  /** Buttons (stacked) or a spinner. */
  actions?: ReactNode;
  /** Cover whatever is on screen; the caller adds the z-index. */
  overlay?: boolean;
  className?: string;
  role?: 'alert';
  'aria-live'?: 'assertive';
  'data-testid'?: string;
}

export const messageButtonClass = 'w-full min-h-12!';

/** The same text in the other language, quieter, under the Finnish one. */
export const MessageSecondLanguage = ({ title, children }: { title: ReactNode; children: ReactNode }) => (
  <div lang="en" className="mt-5">
    <h2 className="font-display text-xl font-bold text-ink-2">{title}</h2>
    <p className="mt-1 text-sm text-ink-3">{children}</p>
  </div>
);

export const MessageSpinner = ({ label }: { label?: string }) => (
  <div
    className="mx-auto h-10 w-10 animate-spin rounded-full border-4 border-surface-2 border-t-action"
    {...(label ? { role: 'status', 'aria-label': label } : { 'aria-hidden': true })}
  />
);

const MessagePage = ({ title, children, actions, overlay = false, className = '', ...rest }: MessagePageProps) => (
  <div
    className={`s1-canvas font-ui text-ink ${overlay ? 'fixed inset-0 overflow-y-auto' : 'relative'} ${className}`}
    {...rest}
  >
    <div className="flex min-h-screen min-h-[100dvh] flex-col items-center justify-center px-6 pt-[max(2rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))]">
      <p className="mb-4 font-[family-name:var(--font-rajdhani)] text-6xl font-bold tracking-[0.01em] text-action">MatchOps</p>
      <div className="w-full max-w-sm text-center">
        <h1 className="font-display text-3xl font-bold text-ink">{title}</h1>
        {children && <div className="mt-2 text-ink-2">{children}</div>}
        {actions && <div className="mt-6 space-y-3">{actions}</div>}
      </div>
    </div>
  </div>
);

export default MessagePage;
