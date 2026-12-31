'use client'; // modalStyles.tsx (the button style) can only be imported by client components

import Link from 'next/link';
import MessagePage, { MessageSecondLanguage, messageButtonClass } from '@/components/MessagePage';
import { primaryButtonStyle } from '@/styles/modalStyles';

/** Both languages: this page does not know which one the coach uses. */
export default function NotFound() {
  return (
    <MessagePage
      title={
        <>
          <span className="mb-1 block font-ui text-sm font-semibold tracking-[0.14em] text-ink-3">404</span>
          <span lang="fi">Sivua ei löytynyt</span>
        </>
      }
      actions={
        <Link href="/" className={`${primaryButtonStyle} ${messageButtonClass}`}>
          <span>
            <span lang="fi">Etusivulle</span>{' / '}
            <span lang="en">Go Home</span>
          </span>
        </Link>
      }
    >
      <p lang="fi">Etsimääsi sivua ei ole olemassa.</p>
      <MessageSecondLanguage title="Page Not Found">
        The page you&apos;re looking for doesn&apos;t exist.
      </MessageSecondLanguage>
    </MessagePage>
  );
}
