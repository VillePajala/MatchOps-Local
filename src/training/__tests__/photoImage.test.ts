/**
 * The photo for "Luonnostele (AI)" -> "Kuva": size, crop, turn, EXIF
 * orientation, file checks and the capped JPEG export. jsdom has no canvas,
 * so the canvas is a recording mock.
 */
import {
  CROP_MIN,
  FULL_CROP,
  PHOTO_FILE_MAX_BYTES,
  PHOTO_MAX_CHARS,
  PHOTO_MAX_PX,
  PHOTO_SMALL_PX,
  PHOTO_WORKING_MAX_PX,
  PhotoError,
  applyOrientation,
  checkPhotoFile,
  clampCrop,
  cropPixels,
  croppedOutputSize,
  dragCrop,
  exportCroppedPhoto,
  fitWithin,
  isHeicFile,
  loadPhoto,
  orientedSize,
  photoImageTokens,
  readJpegOrientation,
  turnCrop,
  turnPhoto,
  turnedSize,
  type WorkingPhoto,
} from '../photoImage';

// ---- a recording canvas ----
interface Ctx {
  setTransform: jest.Mock;
  drawImage: jest.Mock;
  fillRect: jest.Mock;
  fillStyle: string;
  imageSmoothingQuality: string;
}
let contexts: Ctx[] = [];
let dataUrlFor: (w: number, h: number, type: string, quality?: number) => string = () => 'data:image/jpeg;base64,AAAA';

beforeEach(() => {
  contexts = [];
  dataUrlFor = () => 'data:image/jpeg;base64,AAAA';
  jest.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
    if (tag !== 'canvas') throw new Error(`unexpected ${tag}`);
    const ctx: Ctx = { setTransform: jest.fn(), drawImage: jest.fn(), fillRect: jest.fn(), fillStyle: '', imageSmoothingQuality: '' };
    contexts.push(ctx);
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ctx,
      toDataURL: (type: string, quality?: number) => dataUrlFor(canvas.width, canvas.height, type, quality),
    };
    return canvas;
  }) as unknown as typeof document.createElement);
});

afterEach(() => {
  jest.restoreAllMocks();
  delete (global as { createImageBitmap?: unknown }).createImageBitmap;
});

describe('sizes', () => {
  it('fitWithin shrinks the longer side to the cap and never enlarges', () => {
    expect(fitWithin(4032, 3024, 1600)).toEqual({ w: 1600, h: 1200 });
    expect(fitWithin(3024, 4032, 1600)).toEqual({ w: 1200, h: 1600 });
    expect(fitWithin(800, 600, 1600)).toEqual({ w: 800, h: 600 });
    expect(fitWithin(10000, 1, 1600)).toEqual({ w: 1600, h: 1 });
  });

  it('turnedSize swaps on odd quarter turns; orientedSize swaps for EXIF 5-8', () => {
    expect(turnedSize(4, 3, 1)).toEqual({ w: 3, h: 4 });
    expect(turnedSize(4, 3, 2)).toEqual({ w: 4, h: 3 });
    for (const o of [1, 2, 3, 4]) expect(orientedSize(4, 3, o)).toEqual({ w: 4, h: 3 });
    for (const o of [5, 6, 7, 8]) expect(orientedSize(4, 3, o)).toEqual({ w: 3, h: 4 });
  });

  it('the output for a crop is at most PHOTO_MAX_PX on the longer side', () => {
    expect(croppedOutputSize({ width: 2048, height: 1536 }, FULL_CROP)).toEqual({ w: PHOTO_MAX_PX, h: 1200 });
    expect(croppedOutputSize({ width: 2048, height: 1536 }, { x: 0.5, y: 0.5, w: 0.5, h: 0.5 })).toEqual({ w: 1024, h: 768 });
  });

  it('image tokens grow with the picture and include a margin over the tile rule', () => {
    const small = photoImageTokens(512, 512);
    const large = photoImageTokens(1600, 1200);
    expect(small).toBe(Math.ceil((85 + 170) * 1.5));
    expect(large).toBe(Math.ceil((85 + 170 * 4) * 1.5));
    expect(large).toBeGreaterThan(small);
  });
});

describe('the crop', () => {
  it('clampCrop keeps the rect inside and at least CROP_MIN', () => {
    expect(clampCrop({ x: -0.2, y: 0.9, w: 0.5, h: 0.5 })).toEqual({ x: 0, y: 0.5, w: 0.5, h: 0.5 });
    expect(clampCrop({ x: 0.5, y: 0.5, w: 0, h: 2 })).toEqual({ x: 0.5, y: 0, w: CROP_MIN, h: 1 });
  });

  it('dragging a corner resizes from that corner and stops before the opposite one', () => {
    expect(dragCrop(FULL_CROP, 'nw', 0.25, 0.5)).toEqual({ x: 0.25, y: 0.5, w: 0.75, h: 0.5 });
    expect(dragCrop(FULL_CROP, 'se', -0.5, -0.25)).toEqual({ x: 0, y: 0, w: 0.5, h: 0.75 });
    const tiny = dragCrop(FULL_CROP, 'ne', -5, 5);
    expect(tiny.w).toBeCloseTo(CROP_MIN);
    expect(tiny.h).toBeCloseTo(CROP_MIN);
    expect(tiny.x).toBe(0);
    expect(tiny.y).toBeCloseTo(1 - CROP_MIN);
  });

  it('dragging inside moves the rect without leaving the picture', () => {
    const c = { x: 0.2, y: 0.2, w: 0.5, h: 0.5 };
    const moved = dragCrop(c, 'move', 0.1, -0.1);
    expect(moved.x).toBeCloseTo(0.3);
    expect(moved.y).toBeCloseTo(0.1);
    expect([moved.w, moved.h]).toEqual([0.5, 0.5]);
    expect(dragCrop(c, 'move', 5, 5)).toEqual({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
  });

  it('cropPixels rounds to whole pixels inside the picture', () => {
    expect(cropPixels({ x: 0.25, y: 0.5, w: 0.5, h: 0.5 }, 1000, 600)).toEqual({ sx: 250, sy: 300, sw: 500, sh: 300 });
    expect(cropPixels(FULL_CROP, 3, 3)).toEqual({ sx: 0, sy: 0, sw: 3, sh: 3 });
  });

  it('turnCrop follows a clockwise quarter turn (four turns = the same rect)', () => {
    const c = { x: 0.1, y: 0.2, w: 0.3, h: 0.4 };
    expect(turnCrop(c)).toEqual({ x: 0.4, y: 0.1, w: 0.4, h: 0.3 });
    const back = turnCrop(turnCrop(turnCrop(turnCrop(c))));
    for (const k of ['x', 'y', 'w', 'h'] as const) expect(back[k]).toBeCloseTo(c[k]);
  });
});

describe('EXIF orientation', () => {
  /** A minimal JPEG: SOI, APP1 "Exif" with a one-entry IFD0 (orientation), then SOS. */
  const jpegWithOrientation = (o: number, little: boolean): Uint8Array => {
    const tiff: number[] = little
      ? [0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00, o, 0x00, 0x00, 0x00, 0, 0, 0, 0]
      : [0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, 0x00, 0x01, 0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, o, 0x00, 0x00, 0, 0, 0, 0];
    const app1Body = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00, ...tiff];
    const size = app1Body.length + 2;
    return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, size >> 8, size & 0xff, ...app1Body, 0xff, 0xda, 0x00, 0x02]);
  };

  it('reads the orientation tag in both byte orders', () => {
    for (const o of [1, 3, 6, 8]) {
      expect(readJpegOrientation(jpegWithOrientation(o, true))).toBe(o);
      expect(readJpegOrientation(jpegWithOrientation(o, false))).toBe(o);
    }
  });

  it('is 1 for a non-JPEG, a JPEG without EXIF, junk or an out-of-range value', () => {
    expect(readJpegOrientation(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe(1);
    expect(readJpegOrientation(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0x00, 0x02]))).toBe(1);
    expect(readJpegOrientation(new Uint8Array([0xff, 0xd8, 0x00]))).toBe(1);
    expect(readJpegOrientation(jpegWithOrientation(9, true))).toBe(1);
  });

  it('applyOrientation sets the transform that draws the stored image upright', () => {
    const ctx = { setTransform: jest.fn() } as unknown as CanvasRenderingContext2D;
    applyOrientation(ctx, 6, 300, 400);
    expect(ctx.setTransform).toHaveBeenLastCalledWith(0, 1, -1, 0, 300, 0);
    applyOrientation(ctx, 8, 300, 400);
    expect(ctx.setTransform).toHaveBeenLastCalledWith(0, -1, 1, 0, 0, 400);
    applyOrientation(ctx, 3, 300, 400);
    expect(ctx.setTransform).toHaveBeenLastCalledWith(-1, 0, 0, -1, 300, 400);
    applyOrientation(ctx, 1, 300, 400);
    expect(ctx.setTransform).toHaveBeenLastCalledWith(1, 0, 0, 1, 0, 0);
  });
});

describe('files', () => {
  it('accepts pictures (HEIC by type or name), refuses other files and huge ones', () => {
    expect(checkPhotoFile({ type: 'image/jpeg', size: 1000 })).toBeNull();
    expect(checkPhotoFile({ type: '', name: 'IMG_1.HEIC', size: 1000 })).toBeNull();
    expect(checkPhotoFile({ type: 'application/pdf', name: 'x.pdf', size: 1000 })).toBe('unsupported');
    expect(checkPhotoFile({ type: 'image/png', size: PHOTO_FILE_MAX_BYTES + 1 })).toBe('tooLarge');
    expect(isHeicFile({ type: 'image/heif' })).toBe(true);
    expect(isHeicFile({ type: 'image/png', name: 'a.png' })).toBe(false);
  });

  it('loadPhoto decodes upright (from-image), shrinks to the working size and closes the bitmap', async () => {
    const close = jest.fn();
    const createImageBitmap = jest.fn(async () => ({ width: 4032, height: 3024, close }));
    (global as { createImageBitmap?: unknown }).createImageBitmap = createImageBitmap;
    const photo = await loadPhoto(new File(['x'], 'a.jpg', { type: 'image/jpeg' }));
    expect(createImageBitmap).toHaveBeenCalledWith(expect.any(File), { imageOrientation: 'from-image' });
    expect(photo.width).toBe(PHOTO_WORKING_MAX_PX);
    expect(photo.height).toBe(1536);
    expect(contexts[0].drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 2048, 1536);
    expect(close).toHaveBeenCalled();
  });

  it('loadPhoto fails as unsupported / heic / decode', async () => {
    await expect(loadPhoto(new File(['x'], 'a.txt', { type: 'text/plain' }))).rejects.toEqual(new PhotoError('unsupported'));
    (global as { createImageBitmap?: unknown }).createImageBitmap = jest.fn(async () => {
      throw new Error('cannot decode');
    });
    // The <img> fallback fails too in jsdom (no decoder): HEIC says HEIC, anything else "decode".
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = jest.fn(() => 'blob:x');
    URL.revokeObjectURL = jest.fn();
    const imgSpy = jest.spyOn(window, 'Image').mockImplementation(() => {
      const el = {} as HTMLImageElement;
      Object.defineProperty(el, 'src', { set: () => queueMicrotask(() => el.onerror?.(new Event('error'))) });
      return el;
    });
    await expect(loadPhoto(new File(['x'], 'IMG.HEIC', { type: 'image/heic' }))).rejects.toMatchObject({ kind: 'heic' });
    await expect(loadPhoto(new File(['x'], 'a.jpg', { type: 'image/jpeg' }))).rejects.toMatchObject({ kind: 'decode' });
    imgSpy.mockRestore();
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
  });

  it('turnPhoto swaps the sides and draws with a clockwise turn', () => {
    const photo = { canvas: {} as HTMLCanvasElement, width: 400, height: 300 };
    const turned = turnPhoto(photo);
    expect(turned).toMatchObject({ width: 300, height: 400 });
    expect(contexts[0].setTransform).toHaveBeenCalledWith(0, 1, -1, 0, 300, 0);
  });
});

describe('the export', () => {
  const working: WorkingPhoto = { canvas: {} as HTMLCanvasElement, width: 2048, height: 1536 };

  it('draws only the cropped area as a JPEG (re-encoded: no EXIF) at 0.8 when it fits', () => {
    const out = exportCroppedPhoto(working, { x: 0.25, y: 0.25, w: 0.5, h: 0.5 });
    expect(out).toEqual({ dataUrl: 'data:image/jpeg;base64,AAAA', w: 1024, h: 768 });
    expect(contexts[0].drawImage).toHaveBeenCalledWith(working.canvas, 512, 384, 1024, 768, 0, 0, 1024, 768);
    expect(contexts[0].fillStyle).toBe('#ffffff');
  });

  it('steps down quality, then size, until under the cap', () => {
    const calls: [number, number | undefined][] = [];
    dataUrlFor = (w, _h, _type, q) => {
      calls.push([w, q]);
      const big = w > PHOTO_SMALL_PX || (q ?? 1) > 0.6;
      return `data:image/jpeg;base64,${'A'.repeat(big ? PHOTO_MAX_CHARS : 10)}`;
    };
    const out = exportCroppedPhoto(working, FULL_CROP);
    expect(calls).toEqual([
      [1600, 0.8],
      [1600, 0.7],
      [1280, 0.7],
      [1280, 0.55],
    ]);
    expect(out.w).toBe(PHOTO_SMALL_PX);
    expect(out.dataUrl.length).toBeLessThanOrEqual(PHOTO_MAX_CHARS);
  });

  it('throws tooLarge when nothing gets under the cap, and decode when the canvas gives no JPEG', () => {
    dataUrlFor = () => `data:image/jpeg;base64,${'A'.repeat(PHOTO_MAX_CHARS)}`;
    expect(() => exportCroppedPhoto(working, FULL_CROP)).toThrow(new PhotoError('tooLarge'));
    dataUrlFor = () => 'data:,';
    expect(() => exportCroppedPhoto(working, FULL_CROP)).toThrow(new PhotoError('decode'));
  });
});
