/**
 * The share's own fonts (owner's bug report 2026-12-10: the real app drew the
 * pages in the system font). The faces are the app's own files, every weight
 * the renderer uses is awaited, and a slow network never blocks the share.
 */
import { SHARE_FONT_FACES, SHARE_FONT_FAMILY, SHARE_FONT_SPECS, loadShareFonts } from '../shareFonts';

type Face = { family: string; source: string; descriptors: FontFaceDescriptors; load: jest.Mock };
const faces: Face[] = [];
const loaded: string[] = [];
let loadDelay: Promise<void> = Promise.resolve();

beforeEach(() => {
  faces.length = 0;
  loaded.length = 0;
  loadDelay = Promise.resolve();
  (globalThis as unknown as { FontFace: unknown }).FontFace = jest.fn(function (this: Face, family: string, source: string, descriptors: FontFaceDescriptors) {
    Object.assign(this, { family, source, descriptors, load: jest.fn(async () => this) });
    faces.push(this);
  });
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: {
      add: jest.fn(),
      load: jest.fn(async (spec: string) => {
        await loadDelay;
        loaded.push(spec);
        return [];
      }),
    },
  });
});

afterEach(() => {
  delete (globalThis as unknown as { FontFace?: unknown }).FontFace;
  delete (document as unknown as { fonts?: unknown }).fonts;
});

describe('loadShareFonts', () => {
  it("adds the app's own font files (same origin) and awaits every family and weight the renderer uses", async () => {
    const stacks = await loadShareFonts();
    expect(faces.map((f) => f.source)).toEqual(SHARE_FONT_FACES.map((f) => `url(${f.url}) format("woff2")`));
    expect(faces.every((f) => f.source.startsWith('url(/fonts/share/'))).toBe(true);
    expect(faces.every((f) => f.load.mock.calls.length === 1)).toBe(true);
    expect(loaded).toEqual(expect.arrayContaining([...SHARE_FONT_SPECS]));
    expect(SHARE_FONT_SPECS).toEqual(expect.arrayContaining([`italic 800 32px "${SHARE_FONT_FAMILY.display}"`, `500 32px "${SHARE_FONT_FAMILY.body}"`]));
    // Our faces first, the system font last.
    expect(stacks.body.startsWith(`"${SHARE_FONT_FAMILY.body}"`)).toBe(true);
    expect(stacks.display.startsWith(`"${SHARE_FONT_FAMILY.display}"`)).toBe(true);
    expect(stacks.body.endsWith('sans-serif')).toBe(true);
  });

  it('gives up after the timeout and still returns the stacks (the layout holds with a fallback font)', async () => {
    jest.useFakeTimers();
    try {
      loadDelay = new Promise<void>(() => undefined);
      const done = loadShareFonts(1000);
      await jest.advanceTimersByTimeAsync(1000);
      await expect(done).resolves.toEqual(expect.objectContaining({ body: expect.stringContaining('sans-serif') }));
    } finally {
      jest.useRealTimers();
    }
  });

  it('without the Font Loading API: the stacks, no error', async () => {
    delete (globalThis as unknown as { FontFace?: unknown }).FontFace;
    await expect(loadShareFonts()).resolves.toEqual(expect.objectContaining({ display: expect.stringContaining(SHARE_FONT_FAMILY.display) }));
  });
});
