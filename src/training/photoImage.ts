/**
 * The photo that goes to the coach's AI provider in "Luonnostele (AI)" ->
 * "Kuva" (Treenit #35, owner 2026-12-10): a whiteboard, a paper sketch, a
 * printed page or a screenshot, CROPPED and shrunk on the device.
 *
 * Privacy: only the cropped area leaves the device, and only as a fresh JPEG
 * drawn through a canvas - which also drops every EXIF field (location,
 * camera, time). Nothing is stored: the decoded picture lives in memory while
 * the sheet is open.
 *
 * Orientation: phones store a portrait photo as a landscape image plus an
 * EXIF "orientation" tag. createImageBitmap(..., { imageOrientation:
 * 'from-image' }) and an <img> with the CSS default `image-orientation:
 * from-image` both decode it upright (every current mobile browser). Only
 * where neither applies the tag is read here (readJpegOrientation) and the
 * turn is applied by hand (drawOriented).
 *
 * HEIC (iPhone photos): Safari decodes it; most other browsers cannot. Then
 * the decode fails and the sheet says so in plain words ('heic').
 */

/** The longer side of the picture that is sent, in pixels. */
export const PHOTO_MAX_PX = 1600;
/** The second try's longer side when the first one is over the size cap. */
export const PHOTO_SMALL_PX = 1280;
/** The longer side of the in-memory working copy (cropping and turning happen on it). */
export const PHOTO_WORKING_MAX_PX = 2048;
/** What a sent picture stays under: ~400 KB of JPEG as base64 data URL characters. */
export const PHOTO_MAX_CHARS = Math.ceil((400 * 1024 * 4) / 3) + 32;
/** The biggest file accepted at all (a camera photo is a few MB). */
export const PHOTO_FILE_MAX_BYTES = 30 * 1024 * 1024;
/** A crop is at least this fraction of the picture on each side. */
export const CROP_MIN = 0.08;

export type PhotoFailure = 'unsupported' | 'heic' | 'tooLarge' | 'decode';

export class PhotoError extends Error {
  constructor(public readonly kind: PhotoFailure) {
    super(kind);
    this.name = 'PhotoError';
  }
}

/** A crop as fractions (0..1) of the turned working picture. */
export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const FULL_CROP: CropRect = { x: 0, y: 0, w: 1, h: 1 };

/** Quarter turns clockwise. */
export type QuarterTurns = 0 | 1 | 2 | 3;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** `w` x `h` scaled down (never up) so the longer side is at most `max`. */
export function fitWithin(w: number, h: number, max: number): { w: number; h: number } {
  const long = Math.max(w, h);
  if (long <= max || long <= 0) return { w: Math.max(1, Math.round(w)), h: Math.max(1, Math.round(h)) };
  const k = max / long;
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

/** The size after `turns` quarter turns. */
export function turnedSize(w: number, h: number, turns: QuarterTurns): { w: number; h: number } {
  return turns % 2 === 1 ? { w: h, h: w } : { w, h };
}

/** A crop pulled back inside the picture and to at least CROP_MIN on each side. */
export function clampCrop(c: CropRect): CropRect {
  const w = clamp(c.w, CROP_MIN, 1);
  const h = clamp(c.h, CROP_MIN, 1);
  return { x: clamp(c.x, 0, 1 - w), y: clamp(c.y, 0, 1 - h), w, h };
}

export type CropHandle = 'move' | 'nw' | 'ne' | 'sw' | 'se';

/**
 * The crop after dragging a corner (or the inside, 'move') by dx, dy (fractions
 * of the picture). A corner never passes the opposite one; the rect stays inside.
 */
export function dragCrop(start: CropRect, handle: CropHandle, dx: number, dy: number): CropRect {
  if (handle === 'move') {
    return { ...start, x: clamp(start.x + dx, 0, 1 - start.w), y: clamp(start.y + dy, 0, 1 - start.h) };
  }
  let left = start.x;
  let top = start.y;
  let right = start.x + start.w;
  let bottom = start.y + start.h;
  if (handle === 'nw' || handle === 'sw') left = clamp(left + dx, 0, right - CROP_MIN);
  if (handle === 'ne' || handle === 'se') right = clamp(right + dx, left + CROP_MIN, 1);
  if (handle === 'nw' || handle === 'ne') top = clamp(top + dy, 0, bottom - CROP_MIN);
  if (handle === 'sw' || handle === 'se') bottom = clamp(bottom + dy, top + CROP_MIN, 1);
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** The crop in whole pixels of a `w` x `h` picture (at least one pixel each way). */
export function cropPixels(c: CropRect, w: number, h: number): { sx: number; sy: number; sw: number; sh: number } {
  const k = clampCrop(c);
  const sx = Math.round(k.x * w);
  const sy = Math.round(k.y * h);
  return { sx, sy, sw: Math.max(1, Math.min(w - sx, Math.round(k.w * w))), sh: Math.max(1, Math.min(h - sy, Math.round(k.h * h))) };
}

/** A crop turned with the picture (a quarter turn clockwise), so the same area stays selected. */
export function turnCrop(c: CropRect): CropRect {
  return clampCrop({ x: 1 - c.y - c.h, y: c.x, w: c.h, h: c.w });
}

// ---------------------------------------------------------------------------
// EXIF orientation (only for browsers that do not turn the picture themselves)
// ---------------------------------------------------------------------------

/**
 * The EXIF orientation (1..8) of a JPEG, or 1 when it has none or is not a
 * JPEG. Reads only the APP1 header; never throws.
 */
export function readJpegOrientation(bytes: Uint8Array): number {
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (view.byteLength < 4 || view.getUint16(0) !== 0xffd8) return 1;
    let offset = 2;
    while (offset + 4 <= view.byteLength) {
      const marker = view.getUint16(offset);
      const size = view.getUint16(offset + 2);
      if ((marker & 0xff00) !== 0xff00 || size < 2) return 1;
      if (marker === 0xffe1 && offset + 10 <= view.byteLength && view.getUint32(offset + 4) === 0x45786966) {
        const tiff = offset + 10;
        const little = view.getUint16(tiff) === 0x4949;
        const u16 = (o: number) => view.getUint16(o, little);
        const u32 = (o: number) => view.getUint32(o, little);
        const ifd = tiff + u32(tiff + 4);
        const entries = u16(ifd);
        for (let i = 0; i < entries; i++) {
          const entry = ifd + 2 + i * 12;
          if (entry + 10 > view.byteLength) return 1;
          if (u16(entry) === 0x0112) {
            const value = u16(entry + 8);
            return value >= 1 && value <= 8 ? value : 1;
          }
        }
        return 1;
      }
      if (marker === 0xffda) return 1; // image data starts: no EXIF before it
      offset += 2 + size;
    }
    return 1;
  } catch {
    return 1;
  }
}

/** The upright size of a `w` x `h` image stored with EXIF orientation `o`. */
export function orientedSize(w: number, h: number, o: number): { w: number; h: number } {
  return o >= 5 && o <= 8 ? { w: h, h: w } : { w, h };
}

/** Sets the canvas transform that draws a stored image upright (the canvas is already orientedSize). */
export function applyOrientation(ctx: CanvasRenderingContext2D, o: number, w: number, h: number): void {
  // w, h: the upright (canvas) size.
  switch (o) {
    case 2: ctx.setTransform(-1, 0, 0, 1, w, 0); break;
    case 3: ctx.setTransform(-1, 0, 0, -1, w, h); break;
    case 4: ctx.setTransform(1, 0, 0, -1, 0, h); break;
    case 5: ctx.setTransform(0, 1, 1, 0, 0, 0); break;
    case 6: ctx.setTransform(0, 1, -1, 0, w, 0); break;
    case 7: ctx.setTransform(0, -1, -1, 0, w, h); break;
    case 8: ctx.setTransform(0, -1, 1, 0, 0, h); break;
    default: ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
}

// ---------------------------------------------------------------------------
// Files -> the working picture -> the cropped JPEG
// ---------------------------------------------------------------------------

const HEIC = /\.(heic|heif)$/i;
export const isHeicFile = (file: { name?: string; type?: string }): boolean =>
  /image\/hei[cf]/i.test(file.type ?? '') || HEIC.test(file.name ?? '');

/** Why a picked file cannot be used before decoding it, or null when it can be tried. */
export function checkPhotoFile(file: { name?: string; type?: string; size: number }): PhotoFailure | null {
  const type = file.type ?? '';
  if (!type.startsWith('image/') && !isHeicFile(file)) return 'unsupported';
  if (file.size > PHOTO_FILE_MAX_BYTES) return 'tooLarge';
  return null;
}

type Drawable = CanvasImageSource & { width: number; height: number };

interface Decoded {
  image: Drawable;
  /** The orientation still to apply by hand (1 = already upright). */
  orientation: number;
  close: () => void;
}

const cssTurnsImages = (): boolean =>
  typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('image-orientation', 'from-image');

async function decode(file: File): Promise<Decoded> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { image: bitmap, orientation: 1, close: () => bitmap.close() };
    } catch {
      // Fall through to <img> (some browsers decode there what the bitmap path refuses).
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('decode'));
      el.src = url;
    });
    let orientation = 1;
    if (!cssTurnsImages()) orientation = readJpegOrientation(new Uint8Array(await file.slice(0, 128 * 1024).arrayBuffer()));
    const image = Object.assign(img, { width: img.naturalWidth, height: img.naturalHeight });
    return { image, orientation, close: () => undefined };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function newCanvas(w: number, h: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return canvas;
}

/** The picture in memory, upright, at most PHOTO_WORKING_MAX_PX on the longer side. */
export interface WorkingPhoto {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
}

/** Decodes a picked file into the working copy. Throws PhotoError. */
export async function loadPhoto(file: File): Promise<WorkingPhoto> {
  const early = checkPhotoFile(file);
  if (early) throw new PhotoError(early);
  let decoded: Decoded;
  try {
    decoded = await decode(file);
  } catch {
    throw new PhotoError(isHeicFile(file) ? 'heic' : 'decode');
  }
  try {
    const { image, orientation } = decoded;
    if (!image.width || !image.height) throw new PhotoError('decode');
    const upright = orientedSize(image.width, image.height, orientation);
    const { w, h } = fitWithin(upright.w, upright.h, PHOTO_WORKING_MAX_PX);
    const canvas = newCanvas(w, h);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new PhotoError('decode');
    applyOrientation(ctx, orientation, w, h);
    // Drawn in the stored (unturned) frame: the transform turns it upright.
    const stored = orientation >= 5 ? { w: h, h: w } : { w, h };
    ctx.drawImage(image, 0, 0, stored.w, stored.h);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    return { canvas, width: w, height: h };
  } catch (error) {
    throw error instanceof PhotoError ? error : new PhotoError('decode');
  } finally {
    decoded.close();
  }
}

/** The working copy turned a quarter clockwise (a new canvas; the old one is left for the caller to drop). */
export function turnPhoto(photo: WorkingPhoto): WorkingPhoto {
  const canvas = newCanvas(photo.height, photo.width);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new PhotoError('decode');
  ctx.setTransform(0, 1, -1, 0, photo.height, 0);
  ctx.drawImage(photo.canvas, 0, 0);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return { canvas, width: photo.height, height: photo.width };
}

/** The size of the picture that will be sent for this crop (before any second, smaller try). */
export function croppedOutputSize(photo: { width: number; height: number }, crop: CropRect): { w: number; h: number } {
  const { sw, sh } = cropPixels(crop, photo.width, photo.height);
  return fitWithin(sw, sh, PHOTO_MAX_PX);
}

/** The cropped area as a JPEG data URL under PHOTO_MAX_CHARS. Throws PhotoError('tooLarge') when it cannot get there. */
export function exportCroppedPhoto(photo: WorkingPhoto, crop: CropRect): { dataUrl: string; w: number; h: number } {
  const { sx, sy, sw, sh } = cropPixels(crop, photo.width, photo.height);
  const tries: [number, number][] = [
    [PHOTO_MAX_PX, 0.8],
    [PHOTO_MAX_PX, 0.7],
    [PHOTO_SMALL_PX, 0.7],
    [PHOTO_SMALL_PX, 0.55],
  ];
  for (const [maxPx, quality] of tries) {
    const { w, h } = fitWithin(sw, sh, maxPx);
    const canvas = newCanvas(w, h);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new PhotoError('decode');
    // A white floor: a transparent screenshot must not turn black as JPEG.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(photo.canvas, sx, sy, sw, sh, 0, 0, w, h);
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    if (!/^data:image\/jpeg;base64,/.test(dataUrl)) throw new PhotoError('decode');
    if (dataUrl.length <= PHOTO_MAX_CHARS) return { dataUrl, w, h };
  }
  throw new PhotoError('tooLarge');
}

/**
 * Image input tokens for a "high" detail picture, OpenAI's published tile rule
 * (fit in 2048 x 2048, shorter side to 768, then 170 per 512-px tile + 85).
 * Patch-priced models count differently, so the result is rounded up by half
 * again: the estimate is a ceiling.
 */
export function photoImageTokens(w: number, h: number): number {
  let { w: fw, h: fh } = fitWithin(w, h, 2048);
  const short = Math.min(fw, fh);
  if (short > 768) {
    const k = 768 / short;
    fw = Math.round(fw * k);
    fh = Math.round(fh * k);
  }
  const tiles = Math.ceil(fw / 512) * Math.ceil(fh / 512);
  return Math.ceil((85 + 170 * tiles) * 1.5);
}
