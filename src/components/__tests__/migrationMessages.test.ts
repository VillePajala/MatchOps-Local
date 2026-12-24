/**
 * r33 T12: migrationService's messages are fixed English; the wizard shows them in the app's
 * language. Every MIGRATION_MESSAGES value must map (a new message without a translation fails
 * here), and no message ever shows in English in Finnish.
 * @critical
 */
import fi from '../../../public/locales/fi/common.json';
import en from '../../../public/locales/en/common.json';
import { MIGRATION_MESSAGES } from '@/services/migrationService';
import { MIGRATION_MESSAGES as LEAF } from '@/services/migrationMessages';
import { translateMigrationMessage } from '../MigrationWizard';

type Tree = { [key: string]: string | Tree };

/** A t() over one locale file that records the keys it was asked for. */
function localeT(tree: Tree, asked: string[]) {
  return (key: string, fallback: string): string => {
    asked.push(key);
    const value = key.split('.').reduce<string | Tree | undefined>((o, k) => (o && typeof o === 'object' ? o[k] : undefined), tree);
    return typeof value === 'string' ? value : fallback;
  };
}

describe('translateMigrationMessage', () => {
  it.each(Object.entries(MIGRATION_MESSAGES))('%s maps to a translated text in both languages', (_name, message) => {
    for (const tree of [fi, en] as unknown as Tree[]) {
      const asked: string[] = [];
      const text = translateMigrationMessage(message, localeT(tree, asked));
      expect(text).not.toBe('');
      expect(asked.length).toBeGreaterThan(0);
      // Every key it asks for is in the locale file (no fallback in use).
      for (const key of asked) {
        const found = key.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Tree)[k] : undefined), tree);
        expect(typeof found).toBe('string');
      }
    }
    // Finnish never shows the English message.
    expect(translateMigrationMessage(message, localeT(fi as unknown as Tree, []))).not.toBe(message);
  });

  it('the service re-exports the same messages', () => {
    expect(MIGRATION_MESSAGES).toBe(LEAF);
  });

  it('the success message reads as one Finnish sentence pair', () => {
    expect(translateMigrationMessage(MIGRATION_MESSAGES.SUCCESS, localeT(fi as unknown as Tree, []))).toBe('Siirto valmis! Tietosi on nyt synkronoitu pilveen.');
  });

  it('an unknown message shows as nothing, never as English', () => {
    expect(translateMigrationMessage('Something new happened.', localeT(fi as unknown as Tree, []))).toBe('');
  });
});
