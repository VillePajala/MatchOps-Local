/**
 * Field drawing utilities for soccer and futsal visualizations.
 *
 * @remarks
 * This module provides functions to draw field/court markings based on
 * the field configuration. It supports both soccer fields and futsal courts
 * with their distinct visual elements.
 */

import type { FieldConfig } from '@/types/fieldConfig';

/**
 * Drawing constants for field rendering.
 * Extracted for maintainability and documentation.
 */
const FIELD_CONSTANTS = {
  /** Margin from canvas edge for field boundary lines (pixels before scaling) */
  LINE_MARGIN: 5,
  /** Radius of penalty spots and center spot (pixels before scaling) */
  SPOT_RADIUS: 3,
  /** Dash pattern for substitution zone lines (pixels before scaling) */
  SUBSTITUTION_DASH: 5,
  /** Shadow settings for 'clean' soccer grass - barely there, so the
   *  thin bright lines stay crisp rather than reading as thick and soft. */
  SOCCER_SHADOW: {
    color: 'rgba(0, 0, 0, 0.12)',
    blur: 1,
    offsetY: 0.5,
  },
  /** Shadow settings for 'classic' (textured) soccer grass - the original look. */
  CLASSIC_SOCCER_SHADOW: {
    color: 'rgba(0, 0, 0, 0.25)',
    blur: 2,
    offsetY: 1,
  },
  /** Mowing bands on 'clean' grass: white at this alpha on every other band. */
  CLEAN_STRIPE_ALPHA: 0.035,
  /** Shadow settings for indoor (futsal) courts - lighter for crisp markings */
  FUTSAL_SHADOW: {
    color: 'rgba(0, 0, 0, 0.14)',
    blur: 1,
    offsetY: 0.5,
  },
} as const;

/**
 * Creates a noise pattern for grass texture effect.
 * @internal Used only by drawFieldBackground
 */
/**
 * Seeded noise tiles, made once per (size, opacity, seed) and reused: a
 * caller that passes a seed gets the very same texture on every paint (the
 * training pictures: the same drill always looks identical, and a long list of
 * thumbnails does not generate noise per picture). Unseeded paints (the match
 * view) keep drawing fresh Math.random noise exactly as before.
 */
const seededNoiseTiles = new Map<string, HTMLCanvasElement | null>();

/** A small deterministic generator (LCG) for the seeded noise. */
function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function createNoisePattern(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  opacity: number,
  seed?: number
): CanvasPattern | null {
  if (typeof document === 'undefined') return null;

  if (seed !== undefined) {
    const key = `${width}x${height}@${opacity}#${seed}`;
    let tile = seededNoiseTiles.get(key);
    if (tile === undefined) {
      tile = createNoiseCanvas(width, height, opacity, seededRandom(seed));
      seededNoiseTiles.set(key, tile);
    }
    return tile ? ctx.createPattern(tile, 'repeat') : null;
  }

  const noiseCanvas = createNoiseCanvas(width, height, opacity, Math.random);
  return noiseCanvas ? ctx.createPattern(noiseCanvas, 'repeat') : null;
}

/** One noise tile: black / white pixels at `opacity`, picked by `random`. */
function createNoiseCanvas(
  width: number,
  height: number,
  opacity: number,
  random: () => number
): HTMLCanvasElement | null {
  const noiseCanvas = document.createElement('canvas');
  noiseCanvas.width = width;
  noiseCanvas.height = height;
  const noiseCtx = noiseCanvas.getContext('2d');
  if (!noiseCtx) return null;

  const imageData = noiseCtx.createImageData(width, height);
  const data = imageData.data;
  const alpha = opacity * 255;
  for (let i = 0; i < data.length; i += 4) {
    const randomValue = random() > 0.5 ? 255 : 0;
    data[i] = randomValue;
    data[i + 1] = randomValue;
    data[i + 2] = randomValue;
    data[i + 3] = alpha;
  }
  noiseCtx.putImageData(imageData, 0, 0);

  return noiseCanvas;
}

/**
 * 'Clean' grass: the edge colour at both goal lines brightening to
 * `centerColor` at the halfway line, plus faint horizontal mowing bands. No
 * noise, no vignette, no lighting - and deterministic, so the colour at the
 * canvas edge is exactly `edgeColor` (getFieldEdgeColors relies on that).
 *
 * The band count should be odd: bands alternate plain / white starting with
 * plain, so both edge bands stay plain and meet the surrounding grass with
 * no seam.
 */
function drawCleanGrass(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  edgeColor: string,
  centerColor: string,
  bands: number
): void {
  const base = ctx.createLinearGradient(0, 0, 0, H);
  base.addColorStop(0, edgeColor);
  base.addColorStop(0.5, centerColor);
  base.addColorStop(1, edgeColor);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, W, H);

  if (bands > 1) {
    const bandH = H / bands;
    ctx.fillStyle = `rgba(255, 255, 255, ${FIELD_CONSTANTS.CLEAN_STRIPE_ALPHA})`;
    for (let i = 1; i < bands; i += 2) {
      ctx.fillRect(0, i * bandH, W, bandH);
    }
  }
}

/** Mix two #rrggbb colours: `amount` (0-1) of `b` into `a`. */
function mixHex(a: string, b: string, amount: number): string {
  const parse = (hex: string) => {
    const h = hex.replace('#', '');
    const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
    return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
  };
  const ca = parse(a);
  const cb = parse(b);
  return (
    '#' +
    ca
      .map((v, i) => Math.round(v + (cb[i] - v) * amount))
      .map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0'))
      .join('')
  );
}

/**
 * The colour the painted field has along its top and bottom edges, for the
 * grass painted behind the canvas (the match view's pitch box), so a gap
 * while the canvas resizes shows matching grass with no visible seam.
 *
 * 'clean' grass is exact (its edges are plain `fieldColor`). The textured
 * 'classic' grass is matched as closely as its noise allows: the average of
 * its texture, then its top highlight and bottom shade. Futsal keeps the
 * values its court has always used.
 */
export function getFieldEdgeColors(config: FieldConfig): { top: string; bottom: string } {
  const { style } = config;
  if (style.grass === 'clean') {
    return { top: style.fieldColor, bottom: style.fieldColor };
  }
  if (config.gameType === 'futsal') {
    const edge = mixHex(style.fieldColor, '#000000', 0.14);
    return { top: edge, bottom: edge };
  }
  // Classic grass: the noise layers average to mid grey at ~5%, the top edge
  // gets 3% shade plus ~6% of the overhead highlight, the bottom 25% shade
  // plus ~1% highlight.
  const textured = style.showGrassTexture ? mixHex(style.fieldColor, '#808080', 0.05) : style.fieldColor;
  return {
    top: mixHex(mixHex(textured, '#000000', 0.03), '#ffffff', 0.06),
    bottom: mixHex(mixHex(textured, '#000000', 0.25), '#ffffff', 0.0125),
  };
}

/**
 * Draws the field background (base color and texture).
 *
 * `options.seed` makes the texture deterministic (seeded, cached noise tiles):
 * the training drill pictures pass one so a drill always looks the same and
 * lists stay fast. Without it (the match view) the noise is random per paint,
 * as it always was.
 */
export function drawFieldBackground(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  config: FieldConfig,
  options: { seed?: number } = {}
): void {
  const { style } = config;
  const { seed } = options;

  if (style.grass === 'clean') {
    drawCleanGrass(ctx, W, H, style.fieldColor, style.centerColor ?? style.fieldColor, style.stripeCount);
    return;
  }

  // 1. Base field color
  ctx.fillStyle = style.fieldColor;
  ctx.fillRect(0, 0, W, H);

  // 2. Add texture for grass fields
  if (style.showGrassTexture) {
    // Cloud-like pattern
    const cloudPattern = createNoisePattern(ctx, 400, 400, 0.02, seed);
    if (cloudPattern) {
      ctx.fillStyle = cloudPattern;
      ctx.fillRect(0, 0, W, H);
    }

    // Fine grain pattern
    const grainPattern = createNoisePattern(ctx, 100, 100, 0.03, seed === undefined ? undefined : seed + 1);
    if (grainPattern) {
      ctx.fillStyle = grainPattern;
      ctx.fillRect(0, 0, W, H);
    }

    // Mowing stripes
    if (style.stripeCount > 0) {
      const stripeWidth = W / style.stripeCount;
      ctx.globalCompositeOperation = 'soft-light';
      for (let i = 0; i < style.stripeCount; i++) {
        ctx.fillStyle = (i % 2 === 0) ? 'rgba(255, 255, 255, 0.04)' : 'rgba(0, 0, 0, 0.04)';
        ctx.fillRect(i * stripeWidth, 0, stripeWidth, H);
      }
      ctx.globalCompositeOperation = 'source-over';
    }
  }

  // 3. Lighting overlays
  if (config.gameType === 'futsal') {
    // Indoor courts generally look better with a subtle vignette + soft overhead hotspot,
    // and a gentle diagonal sheen rather than a strong top-to-bottom dark gradient.

    // Subtle grain (kept very low to avoid visual noise)
    const grainPattern = createNoisePattern(ctx, 140, 140, 0.015, seed === undefined ? undefined : seed + 2);
    if (grainPattern) {
      ctx.globalCompositeOperation = 'overlay';
      ctx.fillStyle = grainPattern;
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'source-over';
    }

    // Overhead hotspot
    const hotspotRadius = Math.max(W, H) * 0.9;
    const hotspot = ctx.createRadialGradient(
      W / 2, H * 0.42, 0,
      W / 2, H * 0.42, hotspotRadius
    );
    hotspot.addColorStop(0, 'rgba(255, 255, 255, 0.08)');
    hotspot.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = hotspot;
    ctx.fillRect(0, 0, W, H);

    // Vignette
    const vignetteRadius = Math.max(W, H) * 0.85;
    const vignette = ctx.createRadialGradient(
      W / 2, H / 2, vignetteRadius * 0.2,
      W / 2, H / 2, vignetteRadius
    );
    vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vignette.addColorStop(1, 'rgba(0, 0, 0, 0.22)');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, W, H);

    // Diagonal sheen
    ctx.globalCompositeOperation = 'soft-light';
    const sheen = ctx.createLinearGradient(0, H * 0.15, W, H * 0.85);
    sheen.addColorStop(0, 'rgba(255, 255, 255, 0)');
    sheen.addColorStop(0.5, 'rgba(255, 255, 255, 0.06)');
    sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'source-over';
  } else {
    const linearGradient = ctx.createLinearGradient(0, 0, 0, H);
    linearGradient.addColorStop(0, 'rgba(0, 0, 0, 0.03)');
    linearGradient.addColorStop(1, 'rgba(0, 0, 0, 0.25)');
    ctx.fillStyle = linearGradient;
    ctx.fillRect(0, 0, W, H);

    const hotspotRadius = H * 0.8;
    const radialGradient = ctx.createRadialGradient(
      W / 2, H * 0.3, 0,
      W / 2, H * 0.3, hotspotRadius
    );
    radialGradient.addColorStop(0, 'rgba(255, 255, 255, 0.10)');
    radialGradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = radialGradient;
    ctx.fillRect(0, 0, W, H);
  }
}

/**
 * Sets up line drawing style with shadows.
 * @param ctx - Canvas 2D rendering context
 * @param config - Field configuration containing style settings
 * @param scale - Scale factor for line width and shadows (default: 1)
 */
function setupLineStyle(
  ctx: CanvasRenderingContext2D,
  config: FieldConfig,
  scale: number = 1
): void {
  ctx.strokeStyle = config.style.lineColor;
  ctx.lineWidth = config.style.lineWidth * scale;
  // Futsal courts read better with crisper markings (less shadow), especially at small sizes.
  // Classic soccer grass keeps its original, softer shadow.
  const shadow = config.style.lineShadow ?? (config.gameType === 'futsal'
    ? FIELD_CONSTANTS.FUTSAL_SHADOW
    : config.style.grass === 'clean'
      ? FIELD_CONSTANTS.SOCCER_SHADOW
      : FIELD_CONSTANTS.CLASSIC_SOCCER_SHADOW);
  ctx.shadowColor = shadow.color;
  ctx.shadowBlur = shadow.blur * scale;
  ctx.shadowOffsetY = shadow.offsetY * scale;
  ctx.lineJoin = config.gameType === 'futsal' ? 'round' : 'miter';
}

/**
 * Resets shadow effects after drawing.
 * @param ctx - Canvas 2D rendering context
 */
function resetShadow(ctx: CanvasRenderingContext2D): void {
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
}

/**
 * Draws the outer boundary and halfway line.
 * @param ctx - Canvas 2D rendering context
 * @param W - Field width in pixels
 * @param H - Field height in pixels
 * @param lineMargin - Margin from canvas edge in pixels
 */
function drawBoundaryAndHalfway(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  lineMargin: number
): void {
  // Outer boundary
  ctx.beginPath();
  ctx.strokeRect(lineMargin, lineMargin, W - 2 * lineMargin, H - 2 * lineMargin);

  // Halfway line
  ctx.beginPath();
  ctx.moveTo(lineMargin, H / 2);
  ctx.lineTo(W - lineMargin, H / 2);
  ctx.stroke();
}

/**
 * Only the outer boundary and the halfway line, in the field's line style (the training pictures'
 * "Vain rajat" lines): no circle, areas, arcs, spots or corners.
 */
export function drawFieldBounds(ctx: CanvasRenderingContext2D, W: number, H: number, config: FieldConfig, scale: number = 1): void {
  ctx.save();
  setupLineStyle(ctx, config, scale);
  drawBoundaryAndHalfway(ctx, W, H, FIELD_CONSTANTS.LINE_MARGIN * scale);
  resetShadow(ctx);
  ctx.restore();
}

/**
 * Draws the center circle and center spot.
 * @param ctx - Canvas 2D rendering context
 * @param W - Field width in pixels
 * @param H - Field height in pixels
 * @param config - Field configuration containing center circle settings
 * @param scale - Scale factor for spot radius (default: 1)
 */
function drawCenterCircle(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  config: FieldConfig,
  scale: number = 1
): void {
  const centerRadius = Math.min(W, H) * config.centerCircle.radius;

  // Center circle
  ctx.beginPath();
  ctx.arc(W / 2, H / 2, centerRadius, 0, Math.PI * 2);
  ctx.stroke();

  // Center spot (no shadow)
  resetShadow(ctx);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
  const spotRadius = FIELD_CONSTANTS.SPOT_RADIUS * scale;
  ctx.beginPath();
  ctx.arc(W / 2, H / 2, spotRadius, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * Draws corner arcs at all four corners.
 * @param ctx - Canvas 2D rendering context
 * @param W - Field width in pixels
 * @param H - Field height in pixels
 * @param config - Field configuration containing corner arc settings
 * @param lineMargin - Margin from canvas edge in pixels
 */
function drawCornerArcs(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  config: FieldConfig,
  lineMargin: number
): void {
  const cornerRadius = Math.min(W, H) * config.cornerArc.radius;

  // Top-left
  ctx.beginPath();
  ctx.arc(lineMargin, lineMargin, cornerRadius, 0, Math.PI / 2);
  ctx.stroke();

  // Top-right
  ctx.beginPath();
  ctx.arc(W - lineMargin, lineMargin, cornerRadius, Math.PI / 2, Math.PI);
  ctx.stroke();

  // Bottom-left
  ctx.beginPath();
  ctx.arc(lineMargin, H - lineMargin, cornerRadius, Math.PI * 1.5, 0);
  ctx.stroke();

  // Bottom-right
  ctx.beginPath();
  ctx.arc(W - lineMargin, H - lineMargin, cornerRadius, Math.PI, Math.PI * 1.5);
  ctx.stroke();
}

/**
 * Draws goals at both ends of the field.
 * @param ctx - Canvas 2D rendering context
 * @param W - Field width in pixels
 * @param H - Field height in pixels
 * @param config - Field configuration containing goal dimensions
 * @param lineMargin - Margin from canvas edge in pixels
 */
function drawGoals(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  config: FieldConfig,
  lineMargin: number
): void {
  const goalWidth = W * config.goal.width;
  const goalHeight = config.goal.height;

  // Brighter on 'clean' grass (thin bright lines); the original value otherwise.
  ctx.fillStyle = config.style.grass === 'clean' ? 'rgba(255, 255, 255, 0.93)' : 'rgba(255, 255, 255, 0.9)';

  // Top goal
  ctx.fillRect((W - goalWidth) / 2, lineMargin, goalWidth, goalHeight);

  // Bottom goal
  ctx.fillRect((W - goalWidth) / 2, H - lineMargin - goalHeight, goalWidth, goalHeight);
}

/**
 * Draws soccer-specific field markings (rectangular penalty areas).
 */
export function drawSoccerMarkings(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  config: FieldConfig,
  scale: number = 1
): void {
  const lineMargin = FIELD_CONSTANTS.LINE_MARGIN * scale;
  const centerRadius = Math.min(W, H) * config.centerCircle.radius;
  const penaltyBoxWidth = W * config.penaltyArea.width;
  const penaltyBoxHeight = H * config.penaltyArea.height;
  const goalBoxWidth = W * config.goalArea.width;
  const goalBoxHeight = H * config.goalArea.height;
  const penaltySpotDist = H * config.penaltySpotDistance;

  setupLineStyle(ctx, config, scale);

  // Outer boundary and halfway line
  drawBoundaryAndHalfway(ctx, W, H, lineMargin);

  // Center circle
  drawCenterCircle(ctx, W, H, config, scale);

  // Re-setup line style after center circle (which resets shadow)
  setupLineStyle(ctx, config, scale);

  // Top Penalty Area
  const topPenaltyX = (W - penaltyBoxWidth) / 2;
  ctx.beginPath();
  ctx.rect(topPenaltyX, lineMargin, penaltyBoxWidth, penaltyBoxHeight);
  ctx.stroke();

  // Top Penalty Arc (the D)
  if (config.penaltyArc.enabled) {
    ctx.beginPath();
    ctx.arc(W / 2, lineMargin + penaltyBoxHeight, centerRadius * config.penaltyArc.radiusMultiplier, 0, Math.PI, false);
    ctx.stroke();
  }

  // Top Goal Area (6-yard box)
  if (config.goalArea.enabled) {
    const topGoalX = (W - goalBoxWidth) / 2;
    ctx.beginPath();
    ctx.strokeRect(topGoalX, lineMargin, goalBoxWidth, goalBoxHeight);
  }

  // Bottom Penalty Area
  const bottomPenaltyY = H - lineMargin - penaltyBoxHeight;
  ctx.beginPath();
  ctx.rect(topPenaltyX, bottomPenaltyY, penaltyBoxWidth, penaltyBoxHeight);
  ctx.stroke();

  // Bottom Penalty Arc (the D)
  if (config.penaltyArc.enabled) {
    ctx.beginPath();
    ctx.arc(W / 2, H - lineMargin - penaltyBoxHeight, centerRadius * config.penaltyArc.radiusMultiplier, Math.PI, 0, false);
    ctx.stroke();
  }

  // Bottom Goal Area (6-yard box)
  if (config.goalArea.enabled) {
    const topGoalX = (W - goalBoxWidth) / 2;
    const bottomGoalY = H - lineMargin - goalBoxHeight;
    ctx.beginPath();
    ctx.strokeRect(topGoalX, bottomGoalY, goalBoxWidth, goalBoxHeight);
  }

  // Corner arcs
  drawCornerArcs(ctx, W, H, config, lineMargin);

  // Reset shadow for spots and goals
  resetShadow(ctx);

  // Penalty spots
  ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
  const spotRadius = FIELD_CONSTANTS.SPOT_RADIUS * scale;

  // Top penalty spot
  ctx.beginPath();
  ctx.arc(W / 2, lineMargin + penaltySpotDist, spotRadius, 0, Math.PI * 2);
  ctx.fill();

  // Bottom penalty spot
  ctx.beginPath();
  ctx.arc(W / 2, H - lineMargin - penaltySpotDist, spotRadius, 0, Math.PI * 2);
  ctx.fill();

  // Goals
  drawGoals(ctx, W, H, config, lineMargin);
}

/**
 * Draws futsal-specific court markings (arc-shaped penalty areas).
 */
export function drawFutsalMarkings(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  config: FieldConfig,
  scale: number = 1
): void {
  const lineMargin = FIELD_CONSTANTS.LINE_MARGIN * scale;
  const centerX = W / 2;
  const goalHalfWidth = (W * config.goal.width) / 2;
  const leftPostX = centerX - goalHalfWidth;
  const rightPostX = centerX + goalHalfWidth;

  // Ensure the 6m arc doesn't clip outside the side lines in narrow layouts.
  const maxArcRadiusFromSides = Math.max(0, Math.min(leftPostX - lineMargin, (W - lineMargin) - rightPostX));
  const penaltyArcRadius = Math.min(H * config.penaltyArea.height, maxArcRadiusFromSides);
  const penaltySpotDist = Math.min(H * config.penaltySpotDistance, penaltyArcRadius);

  setupLineStyle(ctx, config, scale);

  // Outer boundary and halfway line
  drawBoundaryAndHalfway(ctx, W, H, lineMargin);

  // Center circle
  drawCenterCircle(ctx, W, H, config, scale);

  // Re-setup line style after center circle
  setupLineStyle(ctx, config, scale);

  // === PENALTY AREAS (D-shape) ===
  // Official futsal marking: two quarter circles (radius 6m) from the outside of each goalpost,
  // connected by a straight line parallel to the goal line (at 6m).
  const topGoalLineY = lineMargin;
  const bottomGoalLineY = H - lineMargin;

  // === TOP PENALTY AREA ===
  ctx.beginPath();
  // Start from the outer point on the goal line (left side), arc down to the 6m line,
  // draw the flat 6m line between posts, then arc back up to the goal line (right side).
  ctx.moveTo(leftPostX - penaltyArcRadius, topGoalLineY);
  ctx.arc(leftPostX, topGoalLineY, penaltyArcRadius, Math.PI, Math.PI / 2, true);
  ctx.lineTo(rightPostX, topGoalLineY + penaltyArcRadius);
  ctx.arc(rightPostX, topGoalLineY, penaltyArcRadius, Math.PI / 2, 0, true);
  ctx.stroke();

  // === BOTTOM PENALTY AREA ===
  ctx.beginPath();
  ctx.moveTo(leftPostX - penaltyArcRadius, bottomGoalLineY);
  ctx.arc(leftPostX, bottomGoalLineY, penaltyArcRadius, Math.PI, -Math.PI / 2, false);
  ctx.lineTo(rightPostX, bottomGoalLineY - penaltyArcRadius);
  ctx.arc(rightPostX, bottomGoalLineY, penaltyArcRadius, -Math.PI / 2, 0, false);
  ctx.stroke();

  // Corner arcs (smaller in futsal - 25cm)
  drawCornerArcs(ctx, W, H, config, lineMargin);

  // Substitution zones (if enabled)
  if (config.substitutionZone?.enabled) {
    const zoneLength = H * config.substitutionZone.length;
    const zonePosition = H * config.substitutionZone.position;

    // Set dashed line style for substitution zones
    const dash = FIELD_CONSTANTS.SUBSTITUTION_DASH * scale;
    ctx.setLineDash([dash, dash]);

    // Left side - top zone (above halfway)
    ctx.beginPath();
    ctx.moveTo(lineMargin, H / 2 - zonePosition);
    ctx.lineTo(lineMargin, H / 2 - zonePosition - zoneLength);
    ctx.stroke();

    // Left side - bottom zone (below halfway)
    ctx.beginPath();
    ctx.moveTo(lineMargin, H / 2 + zonePosition);
    ctx.lineTo(lineMargin, H / 2 + zonePosition + zoneLength);
    ctx.stroke();

    // Right side - top zone
    ctx.beginPath();
    ctx.moveTo(W - lineMargin, H / 2 - zonePosition);
    ctx.lineTo(W - lineMargin, H / 2 - zonePosition - zoneLength);
    ctx.stroke();

    // Right side - bottom zone
    ctx.beginPath();
    ctx.moveTo(W - lineMargin, H / 2 + zonePosition);
    ctx.lineTo(W - lineMargin, H / 2 + zonePosition + zoneLength);
    ctx.stroke();

    // Reset to solid line
    ctx.setLineDash([]);
  }

  // Reset shadow for spots and goals
  resetShadow(ctx);

  // Penalty spots
  ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
  const spotRadius = FIELD_CONSTANTS.SPOT_RADIUS * scale;

  // First penalty spot (6m)
  ctx.beginPath();
  ctx.arc(W / 2, lineMargin + penaltySpotDist, spotRadius, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  ctx.arc(W / 2, H - lineMargin - penaltySpotDist, spotRadius, 0, Math.PI * 2);
  ctx.fill();

  // Second penalty spot (10m) - if enabled
  if (config.secondPenaltySpot?.enabled) {
    const secondSpotDist = H * config.secondPenaltySpot.distance;

    // Top second penalty spot
    ctx.beginPath();
    ctx.arc(W / 2, lineMargin + secondSpotDist, spotRadius, 0, Math.PI * 2);
    ctx.fill();

    // Bottom second penalty spot
    ctx.beginPath();
    ctx.arc(W / 2, H - lineMargin - secondSpotDist, spotRadius, 0, Math.PI * 2);
    ctx.fill();
  }

  // Goals
  drawGoals(ctx, W, H, config, lineMargin);
}

/**
 * Draws field markings based on game type.
 * Main entry point for drawing field lines.
 */
export function drawFieldMarkings(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  config: FieldConfig,
  scale: number = 1
): void {
  if (config.gameType === 'futsal') {
    drawFutsalMarkings(ctx, W, H, config, scale);
  } else {
    drawSoccerMarkings(ctx, W, H, config, scale);
  }
}
