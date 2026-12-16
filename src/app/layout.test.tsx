/**
 * The app is dark-only and must say so: without a declared colour scheme, a
 * browser's automatic dark mode (Chrome auto-dark, which also renders the Play
 * app TWA) recolours the already-dark page - orange buttons turned maroon and
 * white scores dark green on a real phone.
 */
import fs from 'fs';
import path from 'path';

// The layout module imports the whole provider tree; only its exports matter here.
jest.mock('@/components/ClientWrapper', () => ({ __esModule: true, default: () => null }));
jest.mock('./QueryProvider', () => ({ __esModule: true, default: () => null }));
jest.mock('@/contexts/AuthProvider', () => ({ AuthProvider: () => null }));
jest.mock('@/contexts/AccountFeaturesProvider', () => ({ AccountFeaturesProvider: () => null }));
jest.mock('@/contexts/SubscriptionContext', () => ({ SubscriptionProvider: () => null }));
jest.mock('@/components/ReConsentModal', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/MarketingConsentPrompt', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/ServiceWorkerRegistration', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/InstallPrompt', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/I18nInitializer', () => ({ __esModule: true, default: () => null }));

import { viewport } from './layout';

describe('root layout colour scheme', () => {
  /** @critical */
  it('declares the dark colour scheme in the viewport export (renders <meta name="color-scheme" content="dark">)', () => {
    expect(viewport.colorScheme).toBe('dark');
  });

  /** @critical */
  it('sets color-scheme: dark on :root in globals.css', () => {
    const css = fs.readFileSync(path.join(__dirname, 'globals.css'), 'utf8');
    expect(css).toMatch(/:root\s*\{[^}]*color-scheme:\s*dark;/);
  });
});
