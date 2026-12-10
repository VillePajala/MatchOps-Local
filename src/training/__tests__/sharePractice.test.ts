/**
 * Release review T12: the shared practice's pages are drawn, encoded and released
 * one at a time, so a weak phone never holds every A4 page canvas at once.
 */
import type { ShareModel } from '../shareModel';

/** Fake page canvases: record whether the previous page was released before the next was drawn. */
const mockPages: Array<{ width: number; height: number; toBlob: (cb: (b: Blob | null) => void) => void }> = [];
const mockReleasedBeforeNext: boolean[] = [];
let mockFailOnPage = -1;
/** jsdom's Blob has no arrayBuffer(): a Blob with one added. */
const mockBlob = (text: string): Blob => {
  const blob = new Blob([text], { type: 'image/png' });
  return Object.assign(blob, { arrayBuffer: async () => Uint8Array.from(text, (c) => c.charCodeAt(0)).buffer });
};
const mockPage = (i: number) => {
  if (i > 0) mockReleasedBeforeNext.push(mockPages[i - 1].width === 0 && mockPages[i - 1].height === 0);
  const page = {
    width: 2339,
    height: 1654,
    toBlob: (cb: (b: Blob | null) => void) => cb(i === mockFailOnPage ? null : mockBlob(`page${i}`)),
  };
  mockPages.push(page);
  return page as unknown as HTMLCanvasElement;
};
const mockLabels = ['Yleiskuva', 'Rondo 4v1', 'Syötä ja liiku'];
jest.mock('../shareRender', () => ({
  ...jest.requireActual('../shareRender'),
  sharePageCanvases: function* () {
    for (let i = 0; i < 3; i++) yield mockPage(i);
  },
  phoneImageCanvases: function* () {
    for (let i = 0; i < 3; i++) yield { canvas: mockPage(i), label: mockLabels[i] };
  },
}));
jest.mock('../sharePdf', () => ({ buildPdf: jest.fn(() => new Uint8Array([1, 2, 3])) }));
/** The fonts: resolved by a test when it wants to (default: at once). */
let mockFontsGate: Promise<void> = Promise.resolve();
const mockLoadShareFonts = jest.fn(async () => {
  await mockFontsGate;
  return { body: '"MatchOps Share Inter", system-ui', display: '"MatchOps Share Barlow", system-ui' };
});
jest.mock('../shareFonts', () => ({ loadShareFonts: () => mockLoadShareFonts() }));

import { waitFor } from '@testing-library/react';
import { makeShareFiles } from '../sharePractice';

const model = { title: 'Syötöt', subtitle: 'ti 8.12.' } as unknown as ShareModel;
const opts = {
  date: '2026-12-08',
  time: '17:30',
  theme: 'Syötöt',
  pageLabel: (n: number, total: number) => `${n}/${total}`,
  phasesLabel: (n: number) => `${n} phases`,
};

beforeEach(() => {
  mockPages.length = 0;
  mockReleasedBeforeNext.length = 0;
  mockFailOnPage = -1;
  mockFontsGate = Promise.resolve();
  mockLoadShareFonts.mockClear();
});

/** Owner's bug report 2026-12-10: the pages were drawn before the fonts had loaded (system font). */
describe('makeShareFiles: the fonts are loaded before anything is drawn', () => {
  it.each(['pdf', 'images'] as const)('%s: no page is drawn until the fonts are loaded', async (kind) => {
    let open!: () => void;
    mockFontsGate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const made = makeShareFiles(model, kind, opts);
    await waitFor(() => expect(mockLoadShareFonts).toHaveBeenCalledTimes(1));
    expect(mockPages).toHaveLength(0);
    open();
    await made;
    expect(mockPages).toHaveLength(3);
  });
});

describe('makeShareFiles: one page in memory at a time', () => {
  it('PDF: each page is encoded and released before the next is drawn', async () => {
    const result = await makeShareFiles(model, 'pdf', opts);
    expect(result.pages).toBe(3);
    expect(result.files[0].name).toBe('2026-12-08-1730-syotot.pdf');
    expect(mockReleasedBeforeNext).toEqual([true, true]);
    expect(mockPages.every((p) => p.width === 0 && p.height === 0)).toBe(true);
  });

  it('images: the same, one PNG per image, named by order and content (01-yleiskuva, 02-<drill>)', async () => {
    const result = await makeShareFiles(model, 'images', opts);
    expect(result.files.map((f) => f.name)).toEqual(['01-yleiskuva.png', '02-rondo-4v1.png', '03-syota-ja-liiku.png']);
    expect(result.pages).toBe(3);
    expect(mockReleasedBeforeNext).toEqual([true, true]);
    expect(mockPages.every((p) => p.width === 0 && p.height === 0)).toBe(true);
  });

  it('a page that cannot be encoded fails the share and is still released', async () => {
    mockFailOnPage = 1;
    await expect(makeShareFiles(model, 'images', opts)).rejects.toThrow('Could not encode the page');
    expect(mockPages).toHaveLength(2);
    expect(mockPages.every((p) => p.width === 0 && p.height === 0)).toBe(true);
  });
});
