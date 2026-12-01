'use client';

import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  CollapsibleModalHeader,
  modalContainerStyle,
  ModalBackgroundEffects,
  primaryButtonStyle,
  secondaryButtonStyle,
} from '@/styles/modalStyles';
import logger from '@/utils/logger';
import { withPage } from '@/config/rulesIndex';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';

/**
 * Reads one page of an official rulebook, in the app.
 *
 * WHY THIS EXISTS: the index gives a law and a page, and the obvious link
 * (`...pdf#page=65`) only works in a desktop PDF viewer. On Android the book
 * opens at page 1, so the page number was information the coach had to act on
 * by hand - which is what the owner reported. This lands on the page.
 *
 * WHAT IT IS NOT: a copy. The file is fetched from the publisher's own public
 * URL, at the coach's request, and never stored or served by us - the app is
 * acting as a reader, the way a browser does. Nothing about the rulebook is
 * bundled; see rulesIndex.ts for why that matters.
 *
 * The fetch uses byte ranges (the hosts send accept-ranges: bytes), so opening
 * one law pulls a few pages rather than a 3MB book - which matters when a coach
 * does this on mobile data at the side of a pitch.
 */
interface RuleViewerModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** The rulebook URL, without a page fragment. */
  url: string | null;
  /** 1-based page to open at. */
  page: number;
  /** What the reader tapped, shown in the header. */
  title: string;
}

type Status = 'idle' | 'loading' | 'ready' | 'error';

/**
 * How long a page may take before the viewer gives up and offers the browser.
 *
 * Without it a reader that never finishes (an engine pdf.js cannot run on, a
 * worker that fails to start, a connection that stalls without erroring) shows
 * "Loading..." forever, and the coach never learns the browser would work.
 * Generous: on mobile data a first page is a few range requests.
 */
export const RULE_VIEWER_LOAD_TIMEOUT_MS = 20_000;

const RuleViewerModal: React.FC<RuleViewerModalProps> = ({ isOpen, onClose, url, page, title }) => {
  const { t } = useTranslation();
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const wrapRef = React.useRef<HTMLDivElement | null>(null);
  // The loaded document, kept so paging does not re-download it.
  const docRef = React.useRef<{
    numPages: number;
    getPage: (n: number) => Promise<unknown>;
    destroy: () => Promise<void>;
  } | null>(null);
  const renderTaskRef = React.useRef<{ cancel: () => void } | null>(null);

  const [status, setStatus] = React.useState<Status>('idle');
  const [current, setCurrent] = React.useState(page);
  const [total, setTotal] = React.useState(0);
  /** Bumped on resize so the page re-renders at the new width. */
  const [resizeTick, setResizeTick] = React.useState(0);

  /**
   * A fresh open starts at the law the coach tapped, even if they paged away
   * last time; the page is the whole point of opening it.
   *
   * Adjusted DURING render, not in an effect: an effect runs after the loading
   * effect has already fired for the previous page, so the viewer would fetch
   * and render the stale page and then correct itself - a visible flicker and a
   * wasted range request on mobile data. (Sanctioned adjust-during-render, the
   * same pattern the friendly toggle uses in GameSettingsModal.)
   */
  const [prevOpen, setPrevOpen] = React.useState(isOpen);
  if (prevOpen !== isOpen) {
    setPrevOpen(isOpen);
    if (isOpen) setCurrent(page);
  }

  React.useEffect(() => {
    if (!isOpen || !url) return;
    let cancelled = false;
    // Gave up on this load (see RULE_VIEWER_LOAD_TIMEOUT_MS): a late finish is
    // ignored, since the error view has replaced the canvas by then.
    let timedOut = false;
    const timeout = setTimeout(() => {
      if (cancelled) return;
      timedOut = true;
      logger.warn('[RuleViewerModal] rulebook page did not load in time; offering the browser');
      setStatus('error');
    }, RULE_VIEWER_LOAD_TIMEOUT_MS);

    (async () => {
      setStatus('loading');
      try {
        // Dynamic: pdf.js is ~450KB and only a coach who opens a law needs it.
        // The LEGACY build: the modern one uses Promise.try, Uint8Array.toHex,
        // Math.sumPrecise and Float16Array, which Safari before 18.2 does not
        // have, so on those iPhones the reader never finished.
        const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
        // Same-origin worker: the CSP is worker-src 'self' blob:, and the file
        // is copied from the installed pdfjs-dist at build time so the worker
        // and the library can never be different versions.
        pdfjs.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.mjs';

        if (!docRef.current) {
          const doc = await pdfjs.getDocument({
            url,
            // Range requests: pull the pages being read, not the whole book.
            disableRange: false,
            disableStream: false,
            disableAutoFetch: true,
          }).promise;
          // Closing while the first fetch is in flight is the narrow version of
          // the same leak: release() has already run and found nothing, so this
          // document would never be reachable again and never destroyed.
          if (cancelled || timedOut) {
            await (doc as unknown as { destroy?: () => Promise<void> }).destroy?.();
            return;
          }
          docRef.current = doc as unknown as typeof docRef.current;
          setTotal(doc.numPages);
        }

        const doc = docRef.current;
        if (!doc) return;
        const clamped = Math.min(Math.max(1, current), doc.numPages);
        const pdfPage = (await doc.getPage(clamped)) as {
          getViewport: (o: { scale: number }) => { width: number; height: number };
          render: (o: unknown) => { promise: Promise<void>; cancel: () => void };
        };
        if (cancelled || timedOut) return;

        const canvas = canvasRef.current;
        const ctx = canvas?.getContext('2d');
        if (!canvas || !ctx) return;

        // Fit the width we have, and respect device pixel ratio so the text is
        // legible rather than a blurry upscale on a phone.
        const available = (wrapRef.current?.clientWidth ?? 320) - 8;
        const base = pdfPage.getViewport({ scale: 1 });
        const scale = Math.max(0.2, available / base.width);
        const dpr = Math.min(typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1, 2);
        const viewport = pdfPage.getViewport({ scale: scale * dpr });

        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.width = `${Math.floor(viewport.width / dpr)}px`;
        canvas.style.height = `${Math.floor(viewport.height / dpr)}px`;

        renderTaskRef.current?.cancel();
        const task = pdfPage.render({ canvasContext: ctx, viewport, canvas });
        renderTaskRef.current = task;
        await task.promise;
        if (!cancelled && !timedOut) setStatus('ready');
      } catch (err) {
        // A cancelled render is normal when paging quickly; it is not an error
        // the coach should ever see.
        if ((err as { name?: string })?.name === 'RenderingCancelledException') return;
        if (!cancelled && !timedOut) {
          logger.warn('[RuleViewerModal] could not render the rulebook page', err);
          setStatus('error');
        }
      } finally {
        clearTimeout(timeout);
      }
    })();

    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
  }, [isOpen, url, current, resizeTick]);

  /**
   * Release the document when the sheet closes.
   *
   * destroy() is the part that matters: pdf.js holds a worker and the fetched
   * page data, and dropping the reference alone leaves both alive. On a phone,
   * opening a few laws would then accumulate workers - the exact resource cost
   * this feature was careful to avoid everywhere else.
   */
  const release = React.useCallback(() => {
    renderTaskRef.current?.cancel();
    renderTaskRef.current = null;
    const doc = docRef.current;
    docRef.current = null;
    doc?.destroy?.().catch(() => {
      /* already gone; nothing to do */
    });
  }, []);

  React.useEffect(() => {
    if (!isOpen) {
      release();
      setTotal(0);
      setStatus('idle');
    }
  }, [isOpen, release]);

  // A different book is a different document.
  React.useEffect(() => {
    release();
  }, [url, release]);

  // Unmount must not leak either.
  React.useEffect(() => () => release(), [release]);

  // Orientation change on a phone otherwise leaves the page rendered at the old
  // width until the reader pages away and back.
  React.useEffect(() => {
    if (!isOpen) return;
    let t: ReturnType<typeof setTimeout>;
    const onResize = () => {
      clearTimeout(t);
      t = setTimeout(() => setResizeTick((n) => n + 1), 150);
    };
    window.addEventListener('resize', onResize);
    return () => {
      clearTimeout(t);
      window.removeEventListener('resize', onResize);
    };
  }, [isOpen]);

  useEscapeToClose(isOpen, onClose);


  if (!isOpen) return null;

  const openInBrowser = () => {
    const href = withPage(url, current);
    if (href) window.open(href, '_blank', 'noopener,noreferrer');
  };

  return (
    <div className="fixed inset-0 z-[85] flex" role="dialog" aria-modal="true" aria-label={title}>
      <div className={`${modalContainerStyle} bg-noise-texture relative overflow-hidden h-full w-full flex flex-col`}>
        <ModalBackgroundEffects />
        <div className="relative z-10 flex flex-col h-full min-h-0">
          <CollapsibleModalHeader title={title} onClose={onClose} closeLabel={t('common.close', 'Close')}>
            <p className="font-ui text-sm text-ink-3 px-6 pb-3 text-center">
              {t('ruleViewer.subtitle', 'Official rulebook. Page {{n}}{{total}}.', {
                n: current,
                total: total ? `/${total}` : '',
              })}
            </p>
          </CollapsibleModalHeader>

          <div ref={wrapRef} className="flex-1 min-h-0 overflow-auto px-1 py-2 flex justify-center">
            {status === 'error' ? (
              <div className="p-6 text-center space-y-3">
                <p className="text-sm text-ink-2">
                  {t('ruleViewer.error', 'Could not open the rulebook. Check your connection.')}
                </p>
                <button
                  type="button"
                  onClick={openInBrowser}
                  className={primaryButtonStyle}
                >
                  {t('ruleViewer.openInBrowser', 'Open in browser')}
                </button>
              </div>
            ) : (
              <>
                {status !== 'ready' && (
                  <p className="absolute top-1/2 text-sm text-ink-3" data-testid="rule-viewer-loading">
                    {t('ruleViewer.loading', 'Loading the page...')}
                  </p>
                )}
                {/* A canvas carries no text, so without a label a screen
                    reader finds an unnamed graphic. It cannot read the page
                    either, which is what the browser button beside it is for. */}
                <canvas
                  ref={canvasRef}
                  data-testid="rule-viewer-canvas"
                  role="img"
                  aria-label={t('ruleViewer.canvasLabel', '{{title}}, page {{n}}', { title, n: current })}
                  className="max-w-full"
                />
              </>
            )}
          </div>

          <div className="shrink-0 flex items-center justify-between gap-2 px-4 py-3 border-t border-hairline">
            <button
              type="button"
              onClick={() => setCurrent((p) => Math.max(1, p - 1))}
              disabled={current <= 1 || status === 'error'}
              data-testid="rule-viewer-prev"
              className={secondaryButtonStyle}
            >
              {t('ruleViewer.prev', 'Previous')}
            </button>
            <button
              type="button"
              onClick={openInBrowser}
              className="inline-flex min-h-11 items-center rounded-full px-3 font-ui text-sm font-semibold text-ink-2 hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-action"
            >
              {t('ruleViewer.openInBrowser', 'Open in browser')}
            </button>
            <button
              type="button"
              onClick={() => setCurrent((p) => (total ? Math.min(total, p + 1) : p + 1))}
              disabled={(total > 0 && current >= total) || status === 'error'}
              data-testid="rule-viewer-next"
              className={secondaryButtonStyle}
            >
              {t('ruleViewer.next', 'Next')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default RuleViewerModal;
