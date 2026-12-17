'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiArrowPath, HiArrowsPointingOut, HiOutlineCamera, HiOutlinePhoto, HiOutlineXMark } from 'react-icons/hi2';
import { secondaryButtonStyle, subtextStyle } from '@/styles/modalStyles';
import logger from '@/utils/logger';
import {
  FULL_CROP,
  PhotoError,
  dragCrop,
  loadPhoto,
  turnCrop,
  turnPhoto,
  type CropHandle,
  type CropRect,
  type PhotoFailure,
  type WorkingPhoto,
} from './photoImage';

/**
 * Take or pick a photo, crop it and turn it, all on the device (Treenit #35
 * "Kuva", owner 2026-12-10). Used by "Luonnostele (AI)" and "Harjoitus
 * kuvasta (AI)". The picture stays in memory; the parent exports only the
 * cropped area (photoImage.exportCroppedPhoto) when the coach sends.
 *
 * The crop is a plain rectangle: drag a corner to resize, drag inside to move.
 * No dependency: a few pointer handlers over the preview.
 */

export interface PhotoValue {
  photo: WorkingPhoto;
  crop: CropRect;
}

interface PhotoCropPickerProps {
  value: PhotoValue | null;
  onChange: (value: PhotoValue | null) => void;
  disabled?: boolean;
  testId?: string;
}

const HANDLES: Exclude<CropHandle, 'move'>[] = ['nw', 'ne', 'sw', 'se'];
const HANDLE_POS: Record<Exclude<CropHandle, 'move'>, string> = {
  nw: '-left-3 -top-3 cursor-nwse-resize',
  ne: '-right-3 -top-3 cursor-nesw-resize',
  sw: '-left-3 -bottom-3 cursor-nesw-resize',
  se: '-right-3 -bottom-3 cursor-nwse-resize',
};

/** The preview's longer side in pixels: sharp on a phone, light on memory. */
const PREVIEW_MAX_PX = 1200;

/**
 * The working picture drawn on a canvas. Not an <img>: the app's CSP allows
 * images only from itself (no data: / blob: URLs), and a canvas is not an image load.
 */
function PhotoPreview({ photo, testId }: { photo: WorkingPhoto; testId: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const scale = Math.min(1, PREVIEW_MAX_PX / Math.max(photo.width, photo.height));
  const w = Math.max(1, Math.round(photo.width * scale));
  const h = Math.max(1, Math.round(photo.height * scale));
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(photo.canvas, 0, 0, w, h);
  }, [photo, w, h]);
  return <canvas ref={ref} width={w} height={h} className="absolute inset-0 h-full w-full select-none" aria-hidden="true" data-testid={`${testId}-preview`} />;
}

export default function PhotoCropPicker({ value, onChange, disabled = false, testId = 'photo' }: PhotoCropPickerProps) {
  const { t } = useTranslation();
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointerId: number; handle: CropHandle; start: CropRect; x: number; y: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<PhotoFailure | null>(null);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setFailure(null);
    setLoading(true);
    try {
      const photo = await loadPhoto(file);
      onChange({ photo, crop: FULL_CROP });
    } catch (error) {
      const kind: PhotoFailure = error instanceof PhotoError ? error.kind : 'decode';
      logger.warn('[photoCrop] photo could not be opened', { kind });
      setFailure(kind);
    } finally {
      setLoading(false);
    }
  };

  const fileInput = (ref: React.RefObject<HTMLInputElement | null>, camera: boolean) => (
    <input
      ref={ref}
      type="file"
      accept="image/*,.heic,.heif"
      {...(camera ? { capture: 'environment' as const } : {})}
      className="hidden"
      onChange={(e) => {
        const file = e.target.files?.[0];
        // Cleared at once: the same file can be picked again, and the input keeps nothing.
        e.target.value = '';
        void onFile(file);
      }}
      data-testid={`${testId}-input-${camera ? 'camera' : 'gallery'}`}
    />
  );

  const failureText = (f: PhotoFailure): string =>
    ({
      unsupported: t('training.ai.photo.errorUnsupported', 'That file is not a picture. Pick a photo or a screenshot.'),
      heic: t(
        'training.ai.photo.errorHeic',
        'This browser cannot open HEIC photos. Take a screenshot of the photo, or set the camera to "Most compatible" (JPEG).',
      ),
      tooLarge: t('training.ai.photo.errorTooLarge', 'The picture is too large. Crop it smaller or pick a smaller picture.'),
      decode: t('training.ai.photo.errorDecode', 'The picture could not be opened. Try another one.'),
    })[f];

  const privacy = (
    <p className={subtextStyle} data-testid={`${testId}-privacy`}>
      {t('training.ai.photo.privacy', 'Crop out names and faces – only the cropped area is sent.')}
    </p>
  );

  // ---- crop by pointer ----
  const startDrag = (handle: CropHandle) => (e: React.PointerEvent) => {
    if (!value || disabled || !e.isPrimary) return;
    e.stopPropagation();
    drag.current = { pointerId: e.pointerId, handle, start: value.crop, x: e.clientX, y: e.clientY };
    try {
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    } catch {
      // Capture is a nicety.
    }
  };
  const moveDrag = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId || !value) return;
    const rect = frameRef.current?.getBoundingClientRect();
    const w = rect?.width || 1;
    const h = rect?.height || 1;
    onChange({ ...value, crop: dragCrop(d.start, d.handle, (e.clientX - d.x) / w, (e.clientY - d.y) / h) });
  };
  const endDrag = (e: React.PointerEvent) => {
    if (drag.current?.pointerId === e.pointerId) drag.current = null;
  };

  if (!value) {
    return (
      <div className="flex flex-col gap-2" data-testid={testId}>
        {fileInput(cameraRef, true)}
        {fileInput(galleryRef, false)}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={disabled || loading}
            onClick={() => cameraRef.current?.click()}
            className={`${secondaryButtonStyle} min-h-12! gap-2`}
            data-testid={`${testId}-take`}
          >
            <HiOutlineCamera className="h-5 w-5" aria-hidden="true" />
            {t('training.ai.photo.take', 'Take a photo')}
          </button>
          <button
            type="button"
            disabled={disabled || loading}
            onClick={() => galleryRef.current?.click()}
            className={`${secondaryButtonStyle} min-h-12! gap-2`}
            data-testid={`${testId}-pick`}
          >
            <HiOutlinePhoto className="h-5 w-5" aria-hidden="true" />
            {t('training.ai.photo.pick', 'Pick a picture')}
          </button>
        </div>
        {loading && (
          <p className={subtextStyle} role="status" data-testid={`${testId}-loading`}>
            {t('training.ai.photo.loading', 'Opening the picture…')}
          </p>
        )}
        {failure && (
          <p className="text-sm leading-snug text-ink" role="alert" data-testid={`${testId}-error`} data-failure={failure}>
            {failureText(failure)}
          </p>
        )}
        {privacy}
      </div>
    );
  }

  const { crop } = value;
  const pct = (n: number) => `${n * 100}%`;
  return (
    <div className="flex flex-col gap-2" data-testid={testId}>
      <div className="relative mx-auto w-full max-w-full overflow-hidden rounded-lg bg-black/40" style={{ touchAction: 'none' }}>
        <div ref={frameRef} className="relative mx-auto" style={{
            // As wide as fits, but never taller than about half the screen (the aspect stays exact).
            width: `min(100%, calc(55vh * ${value.photo.width / value.photo.height}))`,
            aspectRatio: `${value.photo.width} / ${value.photo.height}`,
          }}>
          <PhotoPreview photo={value.photo} testId={testId} />
          <div
            role="group"
            aria-label={t('training.ai.photo.cropLabel', 'Crop area: drag the corners')}
            className="absolute cursor-move border-2 border-white"
            style={{ left: pct(crop.x), top: pct(crop.y), width: pct(crop.w), height: pct(crop.h), boxShadow: '0 0 0 9999px rgba(0,0,0,0.55)' }}
            onPointerDown={startDrag('move')}
            onPointerMove={moveDrag}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            data-testid={`${testId}-crop`}
            data-crop={`${crop.x.toFixed(3)},${crop.y.toFixed(3)},${crop.w.toFixed(3)},${crop.h.toFixed(3)}`}
          >
            {HANDLES.map((h) => (
              <span
                key={h}
                className={`absolute h-7 w-7 rounded-full border-2 border-white bg-action/90 shadow ${HANDLE_POS[h]}`}
                onPointerDown={startDrag(h)}
                onPointerMove={moveDrag}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                data-testid={`${testId}-handle-${h}`}
              />
            ))}
          </div>
        </div>
      </div>
      <p className={subtextStyle}>{t('training.ai.photo.cropHint', 'Drag the corners to crop to the drill only.')}</p>
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            try {
              const photo = turnPhoto(value.photo);
              onChange({ photo, crop: turnCrop(value.crop) });
            } catch {
              setFailure('decode');
            }
          }}
          className={`${secondaryButtonStyle} min-h-11! gap-1.5 px-3!`}
          data-testid={`${testId}-rotate`}
        >
          <HiArrowPath className="h-5 w-5" aria-hidden="true" />
          {t('training.ai.photo.rotate', 'Turn 90°')}
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => onChange({ ...value, crop: FULL_CROP })}
          className={`${secondaryButtonStyle} min-h-11! gap-1.5 px-3!`}
          data-testid={`${testId}-full`}
        >
          <HiArrowsPointingOut className="h-5 w-5" aria-hidden="true" />
          {t('training.ai.photo.fullCrop', 'Whole picture')}
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            setFailure(null);
            onChange(null);
          }}
          className={`${secondaryButtonStyle} min-h-11! gap-1.5 px-3!`}
          data-testid={`${testId}-change`}
        >
          <HiOutlineXMark className="h-5 w-5" aria-hidden="true" />
          {t('training.ai.photo.change', 'Other picture')}
        </button>
      </div>
      {failure && (
        <p className="text-sm leading-snug text-ink" role="alert" data-testid={`${testId}-error`} data-failure={failure}>
          {failureText(failure)}
        </p>
      )}
      {privacy}
    </div>
  );
}
