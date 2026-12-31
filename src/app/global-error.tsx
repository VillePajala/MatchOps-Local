'use client';

import * as Sentry from '@sentry/nextjs';
import { useEffect } from 'react';

/**
 * The look travels inside this file on purpose. The page replaces the whole
 * document after a crash, so it must not wait for a stylesheet, a font or a
 * picture that may not come: the layout is the shared message page's
 * (components/MessagePage.tsx) written out as plain CSS, the wordmark is drawn
 * as a shape, and the two fonts (precached by the service worker) fall back to
 * the phone's own. Inline styles are allowed by our CSP (next.config.ts).
 */
const CSS = `
@font-face { font-family: MessageInter; src: url(/fonts/share/inter.woff2) format("woff2"); font-weight: 400 700; font-display: swap; }
@font-face { font-family: MessageBarlow; src: url(/fonts/share/barlowc-700.woff2) format("woff2"); font-weight: 700; font-display: swap; }
.ge-page, .ge-page * { margin: 0; padding: 0; box-sizing: border-box; }
.ge-body { margin: 0; background: #0f172a; }
.ge-page {
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  min-height: 100vh; min-height: 100dvh;
  padding: max(2rem, env(safe-area-inset-top)) 1.5rem max(2rem, env(safe-area-inset-bottom));
  background: radial-gradient(110% 38% at 50% -8%, rgb(30 41 59 / 0.7) 0%, transparent 72%), #0f172a;
  font: 400 1rem/1.5 MessageInter, system-ui, sans-serif; color: #cbd5e1; text-align: center;
}
.ge-page .ge-wordmark { display: block; width: 15.5rem; max-width: 100%; height: auto; margin-bottom: 1rem; fill: #ffb224; }
.ge-text { width: 100%; max-width: 24rem; }
.ge-page h1, .ge-page h2 { font-family: MessageBarlow, "Arial Narrow", system-ui, sans-serif; font-weight: 700; }
.ge-page h1 { margin-bottom: 0.5rem; font-size: 1.875rem; line-height: 1.2; color: #ffffff; }
.ge-page h2 { margin: 1.25rem 0 0.25rem; font-size: 1.25rem; line-height: 1.4; color: #cbd5e1; }
.ge-page .ge-second { font-size: 0.875rem; line-height: 1.43; color: #94a3b8; }
.ge-page button {
  display: block; width: 100%; min-height: 3rem; margin-top: 0.75rem; padding: 0.625rem 1.25rem;
  border: 0; border-radius: 9999px; font: 600 0.9375rem/1.5 MessageInter, system-ui, sans-serif; cursor: pointer;
}
.ge-page button.ge-primary {
  margin-top: 1.5rem; color: #1c0f00; background: linear-gradient(180deg, #ffc64f 0%, #ffab26 50%, #ff8f1a 100%);
  box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.6), inset 0 -1px 0 rgb(120 50 0 / 0.3), 0 1px 2px rgb(0 0 0 / 0.5), 0 12px 22px -10px rgb(255 130 20 / 0.75);
}
.ge-page button.ge-secondary { color: #ffffff; background: rgb(255 255 255 / 0.05); box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.14); }
.ge-page button span { white-space: nowrap; }
.ge-page button:hover { filter: brightness(1.06); }
.ge-page button:focus-visible { outline: 2px solid #ffb224; outline-offset: 2px; }
`;

/** "MatchOps" in Rajdhani Bold, as a shape. The same one is in public/offline.html. */
const WORDMARK =
  'M29.5 8.9H38.4Q39.7 8.9 39.7 10.2V46.3Q39.7 47.5 38.4 47.5H33.5Q32.2 47.5 32.2 46.3V17.8H32L25.9 37.9Q25.5 39.1 24.4 39.1H19.3Q18.2 39.1 17.8 37.9L11.6 17.8H11.3V46.3Q11.3 47 11.1 47.2Q10.9 47.5 10.1 47.5H5.2Q3.9 47.5 3.9 46.3V10.2Q3.9 8.9 5.2 8.9H14.1Q14.9 8.9 15.2 9.8L21.6 31H22L28.4 9.8Q28.6 8.9 29.5 8.9ZM58.2 47.5H56.8Q52 47.5 49.4 45Q46.9 42.5 46.9 37.7V26.7Q46.9 22 49.4 19.4Q52 16.9 56.8 16.9H70.6Q71.9 16.9 71.9 18.2V46.3Q71.9 47.5 70.6 47.5H65.6Q64.3 47.5 64.3 46.3V44.3H64.1Q63.4 45.9 61.7 46.7Q60.1 47.5 58.2 47.5ZM64.3 36.4V24.2Q64.3 23.5 63.6 23.5H58Q56 23.5 55.3 24.3Q54.5 25.1 54.5 27.1V37.4Q54.5 39.3 55.3 40.1Q56 40.9 58 40.9H60.2Q64.3 40.9 64.3 36.4ZM79.8 23.5H77.4Q76.7 23.5 76.4 23.3Q76.1 23 76.1 22.3V18.2Q76.1 16.9 77.4 16.9H79.8Q80.5 16.9 80.5 16.3V10.6Q80.5 9.3 81.8 9.3H86.8Q88.1 9.3 88.1 10.6V16.3Q88.1 16.9 88.8 16.9H93.5Q94.7 16.9 94.7 18.2V22.3Q94.7 23 94.5 23.2Q94.2 23.5 93.5 23.5H88.8Q88.1 23.5 88.1 24.2V37.4Q88.1 39.3 88.9 40.1Q89.8 40.9 91.7 40.9H94.1Q95.3 40.9 95.3 42.2V46.3Q95.3 47 95.1 47.2Q94.8 47.5 94.1 47.5H90.4Q85.7 47.5 83.1 45Q80.5 42.5 80.5 37.8V24.2Q80.5 23.5 79.8 23.5ZM120.4 42.2V46.3Q120.4 47 120.2 47.2Q119.9 47.5 119.2 47.5H110.2Q105.5 47.5 102.9 45Q100.3 42.5 100.3 37.7V26.7Q100.3 22 102.9 19.4Q105.5 16.9 110.2 16.9H119.2Q120.4 16.9 120.4 18.2V22.3Q120.4 23 120.2 23.2Q119.9 23.5 119.2 23.5H111.4Q109.6 23.5 108.8 24.3Q107.9 25.1 107.9 27.1V37.4Q107.9 39.3 108.8 40.1Q109.6 40.9 111.4 40.9H119.2Q120.4 40.9 120.4 42.2ZM132.5 47.5H127.4Q126.2 47.5 126.2 46.3V6.6Q126.2 5.3 127.4 5.3H132.5Q133.8 5.3 133.8 6.6V20.2H134Q135.4 16.9 139.9 16.9H141.8Q151.3 16.9 151.3 26.7V46.3Q151.3 47.5 149.9 47.5H144.9Q143.6 47.5 143.6 46.3V27.1Q143.6 25.1 142.8 24.3Q142 23.5 140.1 23.5H137.9Q133.8 23.5 133.8 28.1V46.3Q133.8 47.5 132.5 47.5ZM169.3 40.9H173.5Q175.4 40.9 176.2 40.1Q177.1 39.3 177.1 37.4V19.1Q177.1 17.2 176.2 16.3Q175.4 15.5 173.5 15.5H169.3Q167.3 15.5 166.6 16.3Q165.8 17.2 165.8 19.1V37.4Q165.8 39.3 166.6 40.1Q167.3 40.9 169.3 40.9ZM174.8 47.5H168.1Q163.3 47.5 160.7 45Q158.2 42.5 158.2 37.7V18.7Q158.2 14 160.7 11.5Q163.3 8.9 168.1 8.9H174.8Q179.5 8.9 182.1 11.5Q184.7 14 184.7 18.7V37.7Q184.7 42.5 182.1 45Q179.5 47.5 174.8 47.5ZM198.2 55.7H193.1Q191.9 55.7 191.9 54.5V18.2Q191.9 16.9 193.1 16.9H198.2Q199.5 16.9 199.5 18.2V20.2H199.7Q200.4 18.5 202.1 17.7Q203.8 16.9 205.6 16.9H208.1Q212.7 16.9 215.1 19.4Q217.4 22 217.4 26.7V37.7Q217.4 42.5 215.1 45Q212.7 47.5 208.1 47.5H205.6Q203.8 47.5 202.1 46.7Q200.4 45.9 199.7 44.3H199.5V54.5Q199.5 55.7 198.2 55.7ZM203.6 40.9H206.3Q208.2 40.9 209 40.1Q209.8 39.3 209.8 37.4V27.1Q209.8 25.1 209 24.3Q208.2 23.5 206.3 23.5H203.6Q199.5 23.5 199.5 28.1V36.4Q199.5 40.9 203.6 40.9ZM235.6 47.5H224.2Q223 47.5 223 46.3V42.4Q223 41.8 223.3 41.5Q223.5 41.2 224.2 41.2H234.2Q237.2 41.2 237.2 39.4V39.1Q237.2 37.7 234.7 36.4L228.8 33.1Q225.7 31.5 224.3 29.7Q222.8 27.9 222.8 25.1Q222.8 20.9 225.1 18.9Q227.3 16.9 232 16.9H242Q243.2 16.9 243.2 18.2V22.1Q243.2 22.7 243 23Q242.8 23.3 242 23.3H233.7Q230.8 23.3 230.8 24.8V25.1Q230.8 26.4 233.3 27.8L239.4 31.4Q242.5 33.1 243.8 34.8Q245 36.6 245 39.5Q245 47.5 235.6 47.5Z';

/**
 * Global error boundary for Next.js App Router
 *
 * IMPORTANT: This component MUST include <html> and <body> tags as per Next.js requirements.
 * The global-error.tsx file is special - it replaces the entire page when an error occurs,
 * including the root layout. Therefore, it needs to provide the full HTML structure.
 *
 * @see https://nextjs.org/docs/app/api-reference/file-conventions/error#global-errorjs
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // Report error to Sentry
    // Wrapped in try/catch to prevent Sentry SDK failures from breaking error boundary
    try {
      Sentry.captureException(error, {
        tags: { handler: 'global-error-boundary' },
      });
    } catch {
      // Sentry failure must not affect error boundary rendering
    }
  }, [error]);

  return (
    // Dark-only, like the app (layout.tsx <head> / globals.css): keeps a browser's
    // automatic dark mode from recolouring this page too.
    <html lang="fi" style={{ colorScheme: 'only dark' }}>
      <body className="ge-body">
        <style>{CSS}</style>
        <main className="ge-page">
          <svg className="ge-wordmark" viewBox="0 0 248 60" width="248" height="60" role="img" aria-label="MatchOps">
            <path d={WORDMARK} />
          </svg>
          <div className="ge-text">
            <h1 lang="fi">Jokin meni pieleen!</h1>
            <p lang="fi">Odottamaton virhe tapahtui. Virhe on raportoitu ja korjaamme sen.</p>
            <h2 lang="en">Something went wrong!</h2>
            <p lang="en" className="ge-second">An unexpected error occurred. The error has been reported and we&apos;re working to fix it.</p>
            <button onClick={reset} className="ge-primary">
              <span lang="fi">Yrit&auml; uudelleen</span>
              {' / '}
              <span lang="en">Try again</span>
            </button>
            <button onClick={() => window.location.href = '/'} className="ge-secondary">
              <span lang="fi">Etusivulle</span>
              {' / '}
              <span lang="en">Go home</span>
            </button>
          </div>
        </main>
      </body>
    </html>
  );
}
