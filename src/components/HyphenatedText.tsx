import React from 'react';
import { useTranslation } from 'react-i18next';
import { hyphenateFor } from '@/utils/hyphenate';

/**
 * `text` with hyphenation points for the app language (see hyphenateFor). When
 * soft hyphens were added, they are shown to the eye only: assistive tech and the
 * accessible name get the plain text from a screen-reader-only copy, so a name
 * never reads (or matches) as "Har­joi­tus...". Use it inside an element with
 * `hyphens-auto` (English then hyphenates by <html lang>).
 */
export function HyphenatedText({ text }: { text: string }) {
  const { i18n } = useTranslation();
  const shown = hyphenateFor(text, i18n?.language);
  if (shown === text) return <>{text}</>;
  return (
    <>
      <span aria-hidden="true">{shown}</span>
      <span className="sr-only">{text}</span>
    </>
  );
}
