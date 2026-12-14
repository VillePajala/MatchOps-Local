/**
 * Paint an SVG element tree onto a canvas, for the shared practice (#8).
 *
 * The drill diagrams are drawn by DrillDiagramBoard (the v2 renderer) as SVG
 * over the grass canvas. To put the very same picture into the PDF and the
 * phone images we paint its SVG elements with the canvas API instead of
 * loading the SVG as an image: the app's CSP allows images only from 'self'
 * (no data: / blob:), and this keeps one renderer for every picture.
 *
 * Covers what the board draws: g (translate / rotate / scale / matrix,
 * opacity), path, circle, ellipse, rect (rounded), line, text (anchor,
 * central baseline, stroke-first paint order) and pattern fills (the goal
 * net), with SVG's inherited presentation attributes.
 */

interface Paint {
  fill: string;
  stroke: string;
  strokeWidth: number;
  strokeOpacity: number;
  fillOpacity: number;
  dash: number[];
  cap: CanvasLineCap;
  join: CanvasLineJoin;
  font: string;
  anchor: string;
  baseline: string;
  strokeFirst: boolean;
}

const DEFAULT_PAINT: Paint = {
  fill: '#000',
  stroke: 'none',
  strokeWidth: 1,
  strokeOpacity: 1,
  fillOpacity: 1,
  dash: [],
  cap: 'butt',
  join: 'miter',
  font: '16px sans-serif',
  anchor: 'start',
  baseline: 'alphabetic',
  strokeFirst: false,
};

const num = (v: string | null | undefined, fallback = 0): number => {
  const n = v === null || v === undefined ? NaN : parseFloat(v);
  return Number.isFinite(n) ? n : fallback;
};

/** The CSS custom properties a font may name (next/font families), resolved once per paint. */
function fontResolver(): (font: string) => string {
  const cache = new Map<string, string>();
  return (font: string) =>
    font.replace(/var\((--[a-z0-9-]+)\)/gi, (_m, name: string) => {
      if (!cache.has(name)) {
        let value = '';
        try {
          value = typeof document !== 'undefined' ? getComputedStyle(document.documentElement).getPropertyValue(name).trim() : '';
        } catch {
          value = '';
        }
        cache.set(name, value || 'sans-serif');
      }
      return cache.get(name) as string;
    });
}

/** Apply an SVG transform list ("translate(1 2) rotate(30 5 5)") to the context. */
export function applyTransform(ctx: CanvasRenderingContext2D, transform: string | null): void {
  if (!transform) return;
  const re = /(matrix|translate|scale|rotate)\s*\(([^)]*)\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(transform))) {
    const args = m[2].split(/[\s,]+/).filter(Boolean).map(Number);
    switch (m[1]) {
      case 'translate':
        ctx.translate(args[0] ?? 0, args[1] ?? 0);
        break;
      case 'scale':
        ctx.scale(args[0] ?? 1, args[1] ?? args[0] ?? 1);
        break;
      case 'rotate': {
        const rad = ((args[0] ?? 0) * Math.PI) / 180;
        if (args.length >= 3) {
          ctx.translate(args[1], args[2]);
          ctx.rotate(rad);
          ctx.translate(-args[1], -args[2]);
        } else ctx.rotate(rad);
        break;
      }
      case 'matrix':
        if (args.length === 6) ctx.transform(args[0], args[1], args[2], args[3], args[4], args[5]);
        break;
    }
  }
}

/** A value from the attribute or the inline style ("stroke-width" / style="stroke-width:2"). */
function prop(el: Element, name: string): string | null {
  const style = el.getAttribute('style');
  if (style) {
    const m = new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`).exec(style);
    if (m) return m[1].trim();
  }
  return el.getAttribute(name);
}

function inherit(el: Element, parent: Paint, resolveFont: (f: string) => string): Paint {
  const p: Paint = { ...parent };
  const fill = prop(el, 'fill');
  if (fill !== null) p.fill = fill;
  const stroke = prop(el, 'stroke');
  if (stroke !== null) p.stroke = stroke;
  const sw = prop(el, 'stroke-width');
  if (sw !== null) p.strokeWidth = num(sw, p.strokeWidth);
  const so = prop(el, 'stroke-opacity');
  if (so !== null) p.strokeOpacity = num(so, 1);
  const fo = prop(el, 'fill-opacity');
  if (fo !== null) p.fillOpacity = num(fo, 1);
  const dash = prop(el, 'stroke-dasharray');
  if (dash !== null) p.dash = dash === 'none' ? [] : dash.split(/[\s,]+/).map(Number).filter((n) => Number.isFinite(n));
  const cap = prop(el, 'stroke-linecap');
  if (cap === 'round' || cap === 'square' || cap === 'butt') p.cap = cap;
  const join = prop(el, 'stroke-linejoin');
  if (join === 'round' || join === 'bevel' || join === 'miter') p.join = join;
  const font = prop(el, 'font');
  if (font) p.font = resolveFont(font);
  const anchor = prop(el, 'text-anchor');
  if (anchor) p.anchor = anchor;
  const baseline = prop(el, 'dominant-baseline');
  if (baseline) p.baseline = baseline;
  const order = prop(el, 'paint-order');
  if (order) p.strokeFirst = order.trim().startsWith('stroke');
  return p;
}

type Patterns = Map<string, CanvasPattern | null>;

function paintStyle(ctx: CanvasRenderingContext2D, value: string, patterns: Patterns): string | CanvasPattern | null {
  if (!value || value === 'none' || value === 'transparent') return null;
  const url = /^url\(#([^)]+)\)$/.exec(value.trim());
  if (url) return patterns.get(url[1]) ?? null;
  return value;
}

function fillAndStroke(ctx: CanvasRenderingContext2D, p: Paint, patterns: Patterns, draw: (mode: 'fill' | 'stroke') => void): void {
  const fill = paintStyle(ctx, p.fill, patterns);
  const stroke = paintStyle(ctx, p.stroke, patterns);
  const doFill = () => {
    if (!fill) return;
    ctx.save();
    ctx.globalAlpha *= p.fillOpacity;
    ctx.fillStyle = fill;
    draw('fill');
    ctx.restore();
  };
  const doStroke = () => {
    if (!stroke || p.strokeWidth <= 0) return;
    ctx.save();
    ctx.globalAlpha *= p.strokeOpacity;
    ctx.strokeStyle = stroke;
    ctx.lineWidth = p.strokeWidth;
    ctx.lineCap = p.cap;
    ctx.lineJoin = p.join;
    ctx.setLineDash(p.dash);
    draw('stroke');
    ctx.restore();
  };
  if (p.strokeFirst) {
    doStroke();
    doFill();
  } else {
    doFill();
    doStroke();
  }
}

function shapePath(el: Element): Path2D | null {
  const tag = el.tagName.toLowerCase();
  const path = new Path2D();
  switch (tag) {
    case 'path': {
      const d = el.getAttribute('d');
      return d ? new Path2D(d) : null;
    }
    case 'circle': {
      const r = num(el.getAttribute('r'));
      if (r <= 0) return null;
      const cx = num(el.getAttribute('cx'));
      const cy = num(el.getAttribute('cy'));
      path.moveTo(cx + r, cy);
      path.arc(cx, cy, r, 0, Math.PI * 2);
      return path;
    }
    case 'ellipse': {
      const rx = num(el.getAttribute('rx'));
      const ry = num(el.getAttribute('ry'));
      if (rx <= 0 || ry <= 0) return null;
      const cx = num(el.getAttribute('cx'));
      const cy = num(el.getAttribute('cy'));
      path.moveTo(cx + rx, cy);
      path.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      return path;
    }
    case 'rect': {
      const w = num(el.getAttribute('width'));
      const h = num(el.getAttribute('height'));
      if (w <= 0 || h <= 0) return null;
      const x = num(el.getAttribute('x'));
      const y = num(el.getAttribute('y'));
      const rx = Math.min(num(el.getAttribute('rx'), num(el.getAttribute('ry'))), w / 2, h / 2);
      if (rx > 0) {
        path.moveTo(x + rx, y);
        path.arcTo(x + w, y, x + w, y + h, rx);
        path.arcTo(x + w, y + h, x, y + h, rx);
        path.arcTo(x, y + h, x, y, rx);
        path.arcTo(x, y, x + w, y, rx);
        path.closePath();
      } else path.rect(x, y, w, h);
      return path;
    }
    case 'line': {
      path.moveTo(num(el.getAttribute('x1')), num(el.getAttribute('y1')));
      path.lineTo(num(el.getAttribute('x2')), num(el.getAttribute('y2')));
      return path;
    }
    default:
      return null;
  }
}

function paintText(ctx: CanvasRenderingContext2D, el: Element, p: Paint, patterns: Patterns): void {
  const text = el.textContent ?? '';
  if (!text) return;
  ctx.save();
  ctx.font = p.font;
  ctx.textAlign = p.anchor === 'middle' ? 'center' : p.anchor === 'end' ? 'right' : 'left';
  ctx.textBaseline = p.baseline === 'central' || p.baseline === 'middle' ? 'middle' : p.baseline === 'hanging' ? 'top' : 'alphabetic';
  const x = num(el.getAttribute('x'));
  const y = num(el.getAttribute('y'));
  fillAndStroke(ctx, p, patterns, (mode) => (mode === 'fill' ? ctx.fillText(text, x, y) : ctx.strokeText(text, x, y)));
  ctx.restore();
}

function walk(ctx: CanvasRenderingContext2D, el: Element, parent: Paint, patterns: Patterns, resolveFont: (f: string) => string): void {
  const tag = el.tagName.toLowerCase();
  if (tag === 'defs' || tag === 'pattern' || tag === 'title' || tag === 'desc') return;
  const display = prop(el, 'display');
  if (display === 'none' || prop(el, 'visibility') === 'hidden') return;
  const p = inherit(el, parent, resolveFont);
  ctx.save();
  applyTransform(ctx, el.getAttribute('transform'));
  const opacity = prop(el, 'opacity');
  const alpha = opacity !== null ? Math.max(0, Math.min(1, num(opacity, 1))) : 1;
  const group = tag === 'g' || tag === 'svg';
  // A group marked as one layer (an arrow's shadow) with an opacity of its own: see paintGroupLayer.
  const layered = group && alpha < 1 && el.hasAttribute('data-layer') && el.children.length > 1 && paintGroupLayer(ctx, el, p, patterns, resolveFont, alpha);
  if (!layered) {
    ctx.globalAlpha *= alpha;
    if (group) {
      for (const child of Array.from(el.children)) walk(ctx, child, p, patterns, resolveFont);
    } else if (tag === 'text') {
      paintText(ctx, el, p, patterns);
    } else {
      const path = shapePath(el);
      if (path) fillAndStroke(ctx, p, patterns, (mode) => (mode === 'fill' ? ctx.fill(path) : ctx.stroke(path)));
    }
  }
  ctx.restore();
}

const LAYERS = new WeakMap<object, HTMLCanvasElement>();

/**
 * A group with an opacity of its own painted as SVG does (owner r13: an arrow's shadow is its shaft
 * and its head in one group): its children at full strength on a layer, then the layer at the
 * group's opacity - so where the children overlap (the shaft's end under the head) it is not
 * darker. Returns false where no layer can be made (the caller paints the children one by one).
 */
function paintGroupLayer(
  ctx: CanvasRenderingContext2D,
  el: Element,
  p: Paint,
  patterns: Patterns,
  resolveFont: (f: string) => string,
  alpha: number,
): boolean {
  if (typeof document === 'undefined' || !ctx.canvas || typeof ctx.getTransform !== 'function') return false;
  // One scratch layer per target canvas, cleared for each group (a picture has a few arrows).
  let layer = LAYERS.get(ctx.canvas);
  if (!layer) {
    layer = document.createElement('canvas');
    LAYERS.set(ctx.canvas, layer);
  }
  if (layer.width !== ctx.canvas.width || layer.height !== ctx.canvas.height) {
    layer.width = ctx.canvas.width;
    layer.height = ctx.canvas.height;
  }
  const lctx = layer.getContext('2d');
  if (!lctx) return false;
  lctx.setTransform(1, 0, 0, 1, 0, 0);
  lctx.clearRect(0, 0, layer.width, layer.height);
  lctx.globalAlpha = 1;
  lctx.setTransform(ctx.getTransform());
  for (const child of Array.from(el.children)) walk(lctx, child, p, patterns, resolveFont);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha *= alpha;
  ctx.drawImage(layer, 0, 0);
  ctx.restore();
  return true;
}

/** The fill patterns the SVG defines (userSpaceOnUse tiles, e.g. the goal net), painted once each. */
function buildPatterns(ctx: CanvasRenderingContext2D, svg: Element, resolveFont: (f: string) => string): Patterns {
  const patterns: Patterns = new Map();
  for (const pattern of Array.from(svg.querySelectorAll('pattern'))) {
    const id = pattern.getAttribute('id');
    const w = num(pattern.getAttribute('width'));
    const h = num(pattern.getAttribute('height'));
    if (!id || w <= 0 || h <= 0) continue;
    // Painted at the target's scale so the tile stays sharp.
    const scale = Math.max(1, Math.round(ctx.getTransform().a));
    const tile = document.createElement('canvas');
    tile.width = Math.ceil(w * scale);
    tile.height = Math.ceil(h * scale);
    const tctx = tile.getContext('2d');
    if (!tctx) {
      patterns.set(id, null);
      continue;
    }
    tctx.scale(scale, scale);
    for (const child of Array.from(pattern.children)) walk(tctx, child, DEFAULT_PAINT, new Map(), resolveFont);
    const canvasPattern = ctx.createPattern(tile, 'repeat');
    if (canvasPattern && typeof canvasPattern.setTransform === 'function') canvasPattern.setTransform(new DOMMatrix().scale(1 / scale));
    patterns.set(id, canvasPattern);
  }
  return patterns;
}

/** Paint the SVG's content in its own pixel space (its viewBox from 0, 0) at the context's current transform. */
export function paintSvg(ctx: CanvasRenderingContext2D, svg: Element): void {
  const resolveFont = fontResolver();
  const patterns = buildPatterns(ctx, svg, resolveFont);
  for (const child of Array.from(svg.children)) walk(ctx, child, DEFAULT_PAINT, patterns, resolveFont);
}
