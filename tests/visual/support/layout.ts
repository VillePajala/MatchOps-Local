/**
 * Hard layout checks for the visual suite. Each one catches a bug class the
 * owner found by hand on a phone; a failure message names the offending
 * elements so the fix starts from the report, not from a hunt.
 *
 *   expectNoHorizontalOverflow(page)        content cut off / sideways scroll
 *   expectNoVerticalScroll(page | locator)  a one-screen view that scrolls
 *   expectNoTextOverflow(locator)           button text that wraps or is cut
 *   expectNoColor(page | locator, range)    e.g. grass green on a futsal screen
 *   colorFraction(page | locator, range)    the share of pixels in a colour range
 */
import { expect, type Locator, type Page } from '@playwright/test';

/** A family of colours as an HSL box: hue in degrees, saturation and lightness 0..1. */
export interface ColorRange {
  name: string;
  hue: readonly [number, number];
  saturation: readonly [number, number];
  lightness: readonly [number, number];
}

/**
 * Pitch grass in every soccer style (fieldConfigs.ts: #1d5c3c..#22683f, #427B44,
 * plus texture and shading). Futsal courts (#3a74a3 blue, wood, red) fall
 * outside it; so do the light UI greens (a win's score, hue ~160, lighter).
 */
export const GRASS_GREEN: ColorRange = {
  name: 'grass green',
  hue: [90, 160],
  saturation: [0.18, 1],
  lightness: [0.1, 0.45],
};

const isPage = (target: Page | Locator): target is Page => 'goto' in target;

/**
 * Nothing on screen runs past the left or right edge of the viewport, and the
 * document does not scroll sideways.
 *
 * An element counts when it is visible and PARTLY off screen (cut by the edge).
 * Elements wholly off screen (a closed side drawer) do not, nor do elements in a
 * sideways-scrolling box or in a box that clips inside the screen (see
 * `excused`). html/body never excuse: overflow-x:hidden there still hides content.
 */
export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const result = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const doc = document.scrollingElement ?? document.documentElement;
    const describe = (el: Element) => {
      const id = el.getAttribute('data-testid');
      const text = (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
      const cls = typeof el.className === 'string' ? el.className.split(' ').slice(0, 3).join('.') : '';
      return `${el.tagName.toLowerCase()}${id ? `[data-testid=${id}]` : cls ? `.${cls}` : ''}${text ? ` "${text}"` : ''}`;
    };
    // Excused: inside a box that scrolls sideways (a carousel), or inside a box
    // that clips WITHIN the screen (a `truncate` label, a card). A box that
    // clips AT the screen edge (a full-width wrapper with overflow:hidden) does
    // not excuse anything: the content is still cut off for the coach.
    const excused = (el: Element): boolean => {
      for (let node = el.parentElement; node && node !== document.body && node !== document.documentElement; node = node.parentElement) {
        const ox = getComputedStyle(node).overflowX;
        if (ox === 'visible') continue;
        if (ox === 'auto' || ox === 'scroll') return true;
        const box = node.getBoundingClientRect();
        if (box.right < vw - 1 && box.left > 1) return true;
      }
      return false;
    };
    const offenders: string[] = [];
    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      if (offenders.length >= 8) break;
      if (el.closest('[aria-hidden="true"], [inert], [hidden]')) continue;
      const html = el as HTMLElement;
      if (typeof html.checkVisibility === 'function' && !html.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      const cutRight = r.left < vw - 1 && r.right > vw + 1;
      const cutLeft = r.right > 1 && r.left < -1;
      if (!cutRight && !cutLeft) continue;
      if (excused(el)) continue;
      // Report only the outermost offender of a subtree.
      const parent = el.parentElement;
      if (parent && offenders.length && parent.getBoundingClientRect().right > vw + 1 && !excused(parent)) continue;
      offenders.push(`${describe(el)} (left ${Math.round(r.left)}, right ${Math.round(r.right)}, viewport ${vw})`);
    }
    return { scrollWidth: doc.scrollWidth, clientWidth: doc.clientWidth, offenders };
  });
  expect(result.offenders, `Elements cut off at the screen edge:\n${result.offenders.join('\n')}`).toEqual([]);
  expect(result.scrollWidth, 'The page scrolls sideways').toBeLessThanOrEqual(result.clientWidth + 1);
}

/**
 * A view declared "one screen": neither it nor anything inside it scrolls
 * vertically (Page = the document). Use on views that must fit a phone screen,
 * e.g. the match view and Treenit's run view.
 */
export async function expectNoVerticalScroll(target: Page | Locator): Promise<void> {
  const handle = isPage(target) ? null : target;
  const page = isPage(target) ? target : target.page();
  const check = (root: Element | null) => {
    const el = root ?? document.scrollingElement ?? document.documentElement;
    const describe = (n: Element) => {
      const id = n.getAttribute('data-testid');
      const cls = typeof n.className === 'string' ? n.className.split(' ').slice(0, 3).join('.') : '';
      return `${n.tagName.toLowerCase()}${id ? `[data-testid=${id}]` : cls ? `.${cls}` : ''}`;
    };
    const scrolls = (n: Element) => n.scrollHeight > n.clientHeight + 1;
    const offenders: string[] = [];
    if (!root) {
      if (scrolls(el)) offenders.push(`document (scrollHeight ${el.scrollHeight} > ${el.clientHeight})`);
    } else {
      const r = root.getBoundingClientRect();
      if (r.bottom > window.innerHeight + 1) offenders.push(`${describe(root)} is taller than the screen (bottom ${Math.round(r.bottom)} > ${window.innerHeight})`);
      for (const n of [root, ...Array.from(root.querySelectorAll('*'))]) {
        const oy = getComputedStyle(n).overflowY;
        if ((oy === 'auto' || oy === 'scroll') && scrolls(n)) {
          const h = n as HTMLElement;
          if (typeof h.checkVisibility === 'function' && !h.checkVisibility({ visibilityProperty: true })) continue;
          if (n.closest('[aria-hidden="true"], [inert], [hidden]')) continue;
          offenders.push(`${describe(n)} scrolls (scrollHeight ${n.scrollHeight} > ${n.clientHeight})`);
        }
      }
    }
    return offenders;
  };
  const offenders = handle ? await handle.evaluate(check) : await page.evaluate(check, null);
  expect(offenders, `A one-screen view scrolls:\n${offenders.join('\n')}`).toEqual([]);
}

export interface TextOverflowOptions {
  /** Most lines one text run may take (default 1: a button label never wraps). */
  maxLines?: number;
  /**
   * Exact texts (a whole label) exempt from the check. Only for KNOWN issues,
   * with a note where they are passed (what, when found, remove when fixed):
   * an exemption is a debt. Exact match, so it never excuses other labels.
   */
  allow?: readonly string[];
}

/**
 * Every visible element matched by `elements` (typically buttons and tabs)
 * shows its text whole: no text run wraps onto more lines than `maxLines`, and
 * no text is cut (an element with clipped content: scrollWidth > clientWidth).
 * Icon-only buttons pass (no text).
 */
export async function expectNoTextOverflow(elements: Locator, options: TextOverflowOptions = {}): Promise<void> {
  const maxLines = options.maxLines ?? 1;
  const allow = options.allow ?? [];
  const offenders = await elements.evaluateAll((els, { maxLines, allow }) => {
    const out: string[] = [];
    const vh = window.innerHeight;
    const vw = window.innerWidth;
    for (const el of els) {
      const h = el as HTMLElement;
      if (typeof h.checkVisibility === 'function' && !h.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      if (el.closest('[aria-hidden="true"], [inert], [hidden]')) continue;
      const box = el.getBoundingClientRect();
      if (box.width < 1 || box.height < 1 || box.bottom < 0 || box.top > vh || box.right < 0 || box.left > vw) continue;
      const label = (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 50);
      if (!label) continue;
      // 1. A text run that wraps: its line boxes sit at more than maxLines heights.
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = (node.textContent ?? '').trim();
        if (!text || allow.includes(text)) continue;
        // Screen-reader-only text (a 1 px clipped box) is not on screen.
        const host = node.parentElement;
        if (host && (host.clientWidth < 2 || host.clientHeight < 2) && getComputedStyle(host).overflow !== 'visible') continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0.5);
        const fontSize = parseFloat(getComputedStyle(node.parentElement ?? (el as Element)).fontSize) || 14;
        const tops: number[] = [];
        for (const r of rects) if (!tops.some((t) => Math.abs(t - r.top) < fontSize * 0.5)) tops.push(r.top);
        if (tops.length > maxLines) out.push(`"${text.slice(0, 40)}" wraps to ${tops.length} lines (in "${label}")`);
      }
      // 2. Text cut off: the element or a descendant clips content wider than itself.
      for (const n of [el, ...Array.from(el.querySelectorAll('*'))]) {
        if (!(n.textContent ?? '').trim()) continue;
        if (n.clientWidth < 2 || n.clientHeight < 2) continue; // screen-reader-only
        if (allow.includes((n.textContent ?? '').trim())) continue;
        const style = getComputedStyle(n);
        if (style.overflowX === 'visible' && style.textOverflow !== 'ellipsis') continue;
        if (n.scrollWidth > n.clientWidth + 1) {
          out.push(`text cut off in "${label}" (scrollWidth ${n.scrollWidth} > ${n.clientWidth})`);
          break;
        }
      }
    }
    return out;
  }, { maxLines, allow: [...allow] });
  expect(offenders, `Text that wraps or is cut off:\n${offenders.join('\n')}`).toEqual([]);
}

/**
 * The share (0..1) of the target's pixels inside `range`, from a real
 * screenshot (so CSS backgrounds and canvases both count).
 */
export async function colorFraction(target: Page | Locator, range: ColorRange): Promise<number> {
  const page = isPage(target) ? target : target.page();
  const png = await target.screenshot({ animations: 'disabled' });
  // Decoded in a blank page: the app's CSP does not allow data: images.
  const scratch = await page.context().newPage();
  try {
    return await scratch.evaluate(
      async ({ b64, range }) => {
        const img = new Image();
        img.src = `data:image/png;base64,${b64}`;
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('no 2d context');
        ctx.drawImage(img, 0, 0);
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        let hits = 0;
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i] / 255;
          const g = data[i + 1] / 255;
          const b = data[i + 2] / 255;
          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          const l = (max + min) / 2;
          const d = max - min;
          if (d === 0) continue; // grey: no hue
          const sat = d / (1 - Math.abs(2 * l - 1));
          let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
          h = (h * 60 + 360) % 360;
          if (
            h >= range.hue[0] && h <= range.hue[1] &&
            sat >= range.saturation[0] && sat <= range.saturation[1] &&
            l >= range.lightness[0] && l <= range.lightness[1]
          ) hits++;
        }
        return hits / (data.length / 4);
      },
      { b64: png.toString('base64'), range },
    );
  } finally {
    await scratch.close();
  }
}

/** At most `maxFraction` of the target's pixels are in `range` (default: 0.5 %). */
export async function expectNoColor(target: Page | Locator, range: ColorRange, maxFraction = 0.005): Promise<void> {
  const fraction = await colorFraction(target, range);
  expect(fraction, `${(fraction * 100).toFixed(1)} % of the pixels are ${range.name}`).toBeLessThanOrEqual(maxFraction);
}

/**
 * Fails when a text in view is cut: clipped by its box (an ellipsis too), broken inside a word, or
 * wider than its own box so that it runs over the next one.
 * For the enlarged projects (large-text, zoomed): a name that no longer fits must take a second
 * line. Names are allowed one way out: a text the app hyphenates itself. `<select>` values are not
 * checked (the browser draws them), nor anything that can be scrolled into view.
 */
export async function expectNoCutText(page: Page): Promise<void> {
  const cut = await page.evaluate(() => {
    const found = new Set<string>();
    const dialogs = [...document.querySelectorAll<HTMLElement>('[role="dialog"], [aria-modal="true"]')].filter((d) => d.checkVisibility());
    const root: HTMLElement = dialogs.at(-1) ?? document.body;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const raw = node.textContent ?? '';
      const text = raw.trim();
      const host = node.parentElement;
      if (!text || !host || !host.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      if (host.closest('[aria-hidden="true"], [inert], option, .sr-only')) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const box = range.getBoundingClientRect();
      if (box.width < 1) continue;

      for (const word of raw.matchAll(/[^\s\-–\u00AD/]+/g)) {
        // After a soft hyphen the drawn hyphen counts as a second line of the word.
        if (raw[word.index - 1] === '\u00AD') continue;
        range.setStart(node, word.index);
        range.setEnd(node, word.index + word[0].length);
        const lines = new Set([...range.getClientRects()].filter((r) => r.width > 0.5).map((r) => Math.round(r.top)));
        if (lines.size > 1) found.add(`"${word[0]}" is broken in the middle`);
      }

      // Out of its own box without being clipped: it runs over its neighbour.
      let block: HTMLElement = host;
      while (/^inline(-block)?$/.test(getComputedStyle(block).display) && block.parentElement) block = block.parentElement;
      const own = block.getBoundingClientRect();
      // A name on a player disc may be a little wider than the disc: that is its look.
      const onDisc = !!block.closest('.rounded-full') && own.width <= 50;
      if (!onDisc && (box.right > own.right + 2 || box.left < own.left - 2)) found.add(`"${text.slice(0, 45)}" runs out of its box`);

      for (let parent: HTMLElement | null = host; parent && parent !== root; parent = parent.parentElement) {
        const { overflowX, overflowY } = getComputedStyle(parent);
        if (/auto|scroll/.test(overflowX + overflowY)) break;
        if (overflowX === 'visible' && overflowY === 'visible') continue;
        const clip = parent.getBoundingClientRect();
        if (box.right > clip.right + 1.5 || box.left < clip.left - 1.5) {
          found.add(`"${text.slice(0, 45)}" is cut (${Math.round(box.width)} px of text in ${Math.round(clip.width)} px)`);
          break;
        }
        // The glyph box is a little taller than a tight line; lost dots, tails or a whole line are more.
        const slack = parseFloat(getComputedStyle(host).fontSize) * 0.16 + 1;
        const inView = box.top < clip.bottom && box.bottom > clip.top; // not a folded-away part
        if (inView && (box.bottom > clip.bottom + slack || box.top < clip.top - slack)) {
          found.add(`"${text.slice(0, 45)}" is cut at the top or bottom`);
          break;
        }
      }
    }
    return [...found];
  });
  expect(cut, 'Every text must fit at this text size').toEqual([]);
}
