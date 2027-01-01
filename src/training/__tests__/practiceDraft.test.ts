import { session } from '../../../tests/fixtures/training';
import type { TFunction } from 'i18next';
import { discardQuestion, draftStillFits, dropPracticeDraft, forgetPracticeDrafts, keepPracticeDraft, readPracticeDrafts, type PracticeDraft } from '../practiceDraft';

const NOW = Date.parse('2027-01-01T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const made = (id: string, at = NOW, over: Partial<PracticeDraft> = {}): PracticeDraft => ({
  at,
  isNew: true,
  base: session({ id, theme: undefined }),
  draft: session({ id, theme: 'Syötöt' }),
  repeat: null,
  ...over,
});

beforeEach(() => window.localStorage.clear());

/**
 * Half-made practices kept on the device: nothing a coach has built may be lost or come back wrong.
 * @critical
 */
describe('practiceDraft', () => {
  it('comes back as it was, newest first, one per practice, each account its own', () => {
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
    keepPracticeDraft('u1', made('a', NOW - 2000));
    keepPracticeDraft('u1', made('b', NOW - 1000, { repeat: true }));
    keepPracticeDraft('u1', made('a', NOW));
    expect(readPracticeDrafts('u1')).toEqual([made('a'), made('b', NOW - 1000, { repeat: true })]);
    expect(readPracticeDrafts('u2')).toEqual([]);
    dropPracticeDraft('u1', 'a');
    expect(readPracticeDrafts('u1').map((d) => d.draft.id)).toEqual(['b']);
    dropPracticeDraft('u1', 'b');
    expect(window.localStorage.getItem('matchops.training.drafts.u1')).toBeNull();
    jest.restoreAllMocks();
  });

  it('keeps five at most and forgets one after two weeks', () => {
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
    ['a', 'b', 'c', 'd', 'e', 'f'].forEach((id, i) => keepPracticeDraft(null, made(id, NOW + i)));
    expect(readPracticeDrafts(null).map((d) => d.draft.id)).toEqual(['f', 'e', 'd', 'c', 'b']);
    expect(readPracticeDrafts(null, NOW + 15 * DAY)).toEqual([]);
    jest.restoreAllMocks();
  });

  it('all of an account\'s drafts go with its data, nobody else\'s', () => {
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
    keepPracticeDraft('u1', made('a'));
    keepPracticeDraft('u1', made('b'));
    keepPracticeDraft('u2', made('c'));
    forgetPracticeDrafts('u1');
    expect(window.localStorage.getItem('matchops.training.drafts.u1')).toBeNull();
    expect(readPracticeDrafts('u2').map((d) => d.draft.id)).toEqual(['c']);
    jest.restoreAllMocks();
  });

  it('unreadable storage is no draft; a full or refused storage does not throw', () => {
    window.localStorage.setItem('matchops.training.drafts.u1', '{oops');
    expect(readPracticeDrafts('u1')).toEqual([]);
    window.localStorage.setItem('matchops.training.drafts.u1', JSON.stringify([{ at: NOW, draft: { id: 'x' } }, null, 3]));
    expect(readPracticeDrafts('u1', NOW)).toEqual([]);
    const setItem = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    expect(() => keepPracticeDraft('u1', made('a'))).not.toThrow();
    setItem.mockRestore();
  });

  it('a new practice fits until it is saved; a saved one only while nobody has changed or deleted it', () => {
    expect(draftStillFits(made('a'), [])).toBe(true);
    expect(draftStillFits(made('a'), [session({ id: 'a' })])).toBe(false);
    const edit = made('a', NOW, { isNew: false });
    // A sync restamps an unchanged practice.
    expect(draftStillFits(edit, [{ ...edit.base, updatedAt: '2027-01-01T09:00:00.000Z' }])).toBe(true);
    expect(draftStillFits(edit, [{ ...edit.base, startTime: '18:00' }])).toBe(false);
    expect(draftStillFits(edit, [])).toBe(false);
  });

  it('asks about the whole practice when it was never saved, about the changes otherwise', () => {
    const t = ((_key: string, text: string) => text) as unknown as TFunction;
    expect(discardQuestion(t, true).title).toBe('Discard this practice session?');
    expect(discardQuestion(t, false).title).toBe('Discard changes?');
  });
});
