/**
 * The shared practice's fonts (#8), loaded by the share code itself before a
 * page is drawn. A canvas only draws with a font that is already loaded, and
 * the app's own next/font faces are loaded lazily (and their CSS variables
 * live on <body>), so on a real phone the pages came out in the system font
 * (owner's bug report 2026-12-10). The files are the app's own (public/fonts/
 * share, SIL OFL, latin subsets, precached by the service worker): same-origin,
 * so allowed by the CSP's font-src 'self', and available offline.
 */

/** Our own family names, so nothing else on the page can shadow them. */
export const SHARE_FONT_FAMILY = { body: 'MatchOps Share Inter', display: 'MatchOps Share Barlow' } as const;

/** The faces the renderer draws with: Inter 400-700 (one variable file), Barlow Condensed 700, 800 and italic 800. */
export const SHARE_FONT_FACES: ReadonlyArray<{ family: string; url: string; weight: string; style: 'normal' | 'italic' }> = [
  { family: SHARE_FONT_FAMILY.body, url: '/fonts/share/inter.woff2', weight: '400 700', style: 'normal' },
  { family: SHARE_FONT_FAMILY.display, url: '/fonts/share/barlowc-700.woff2', weight: '700', style: 'normal' },
  { family: SHARE_FONT_FAMILY.display, url: '/fonts/share/barlowc-800.woff2', weight: '800', style: 'normal' },
  { family: SHARE_FONT_FAMILY.display, url: '/fonts/share/barlowc-800i.woff2', weight: '800', style: 'italic' },
];

/** Every family / weight / style the renderer uses, as `document.fonts.load` specs. */
export const SHARE_FONT_SPECS: readonly string[] = [
  ...['400', '500', '600', '700'].map((w) => `${w} 32px "${SHARE_FONT_FAMILY.body}"`),
  ...['700', '800', 'italic 800'].map((w) => `${w} 32px "${SHARE_FONT_FAMILY.display}"`),
];

/** How long the share waits for the fonts before drawing with what it has. */
export const SHARE_FONT_TIMEOUT_MS = 5000;

let added: Promise<void> | null = null;

const addFaces = (): Promise<void> => {
  if (!added) {
    added = Promise.all(
      SHARE_FONT_FACES.map(async ({ family, url, weight, style }) => {
        const face = new FontFace(family, `url(${url}) format("woff2")`, { weight, style });
        document.fonts.add(face);
        await face.load();
      }),
    ).then(
      () => undefined,
      (e) => {
        added = null; // Try again on the next share.
        throw e;
      },
    );
  }
  return added;
};

const cssVarOnBody = (name: string): string => {
  try {
    // next/font puts its variables on <body> (layout.tsx), not on <html>.
    const from = (el: Element | null) => (el ? getComputedStyle(el).getPropertyValue(name).trim() : '');
    return from(document.body) || from(document.documentElement);
  } catch {
    return '';
  }
};

/**
 * Load the share fonts (awaited, at most `timeoutMs`) and return the font
 * stacks to draw with: our faces first, then the app's next/font faces, then
 * the system font. Never throws: without the fonts the layout still holds
 * (the renderer measures every text it draws).
 */
export async function loadShareFonts(timeoutMs = SHARE_FONT_TIMEOUT_MS): Promise<{ body: string; display: string }> {
  const appBody = cssVarOnBody('--font-inter');
  const appDisplay = cssVarOnBody('--font-barlow-condensed');
  const stacks = {
    body: [`"${SHARE_FONT_FAMILY.body}"`, appBody, 'system-ui', 'sans-serif'].filter(Boolean).join(', '),
    display: [`"${SHARE_FONT_FAMILY.display}"`, appDisplay, `"${SHARE_FONT_FAMILY.body}"`, 'system-ui', 'sans-serif'].filter(Boolean).join(', '),
  };
  if (typeof document === 'undefined' || !document.fonts || typeof FontFace === 'undefined') return stacks;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
  });
  try {
    await Promise.race([
      (async () => {
        await addFaces().catch(() => undefined);
        const appSpecs = [
          ...(appBody ? ['400', '500', '600', '700'].map((w) => `${w} 32px ${appBody}`) : []),
          ...(appDisplay ? ['700', '800', 'italic 800'].map((w) => `${w} 32px ${appDisplay}`) : []),
        ];
        await Promise.all([...SHARE_FONT_SPECS, ...appSpecs].map((f) => document.fonts.load(f).catch(() => undefined)));
      })(),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
  return stacks;
}
