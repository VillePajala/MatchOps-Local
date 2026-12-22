'use client';

import React, { useCallback, useEffect, useRef } from 'react';
import { SOCCER_FIELD_CONFIG } from '@/config/fieldConfigs';
import type { FieldConfig } from '@/types/fieldConfig';
import { drawFieldBackground, drawFieldMarkings } from '@/utils/fieldDrawing';
import { useCanvasRepaint } from '@/hooks/useCanvasRepaint';
import { bendControl, quadPoint } from '@/playbook/motion';

/**
 * The board's drawing primitives shared by the drill diagrams (DrillDiagramBoard), the drill editor
 * and the Pelikirja (which draws through DrillDiagramBoard): the grass canvas, an arrow's path and its
 * head. Moved here from the retired PlaybookPitch (2026-12-22); the drawing is unchanged.
 */

type Point = [number, number];

/** What an arrow's path needs: its kind (a dribble zigzags), ends, bend and whether it leaves a player. */
export interface GeometryArrow {
  kind: string;
  from: Point;
  to: Point;
  bend: number;
  fromId?: string;
}

/**
 * The match view's grass and lines on a canvas. Shared with the training
 * planner's drill diagrams (src/training/DrillDiagramBoard.tsx): `config`
 * picks soccer or futsal, `markings: false` paints plain grass, and
 * `offsetY` / `fullHeight` paint only the top of a longer pitch (a half).
 */
export function GrassCanvas({
  width,
  height,
  config = SOCCER_FIELD_CONFIG,
  markings = true,
  fullHeight,
  maxDpr = 3,
  painter,
}: {
  width: number;
  height: number;
  config?: FieldConfig;
  markings?: boolean;
  /** Paint a pitch this tall and show its top `height` pixels. Default = height. */
  fullHeight?: number;
  /**
   * The highest device pixel ratio painted. Small still pictures (drill
   * thumbnails, many on a screen) cap it lower: a canvas at dpr 3 holds nine
   * times the pixels of its CSS size, and grass needs no such detail.
   */
  maxDpr?: number;
  /**
   * Paints the picture instead of the match grass and lines (opt-in: the
   * training pitch, src/training/trainingPitch.ts). Called with the context
   * already scaled to CSS pixels; `markings` / `fullHeight` / `config` are
   * then the painter's business. Pass a stable function (memoised).
   */
  painter?: (ctx: CanvasRenderingContext2D, width: number, height: number) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const paintH = fullHeight ?? height;
  const paint = useCallback(() => {
    const canvas = ref.current;
    if (!canvas || width <= 0 || height <= 0) return;
    const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, maxDpr) : 1;
    // Re-assigning the size also re-creates a backing store the browser dropped.
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    // Static scenery: willReadFrequently keeps it a CPU-backed canvas, which
    // Android does not wipe in the background like a GPU one.
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (painter) {
      painter(ctx, width, height);
      return;
    }
    drawFieldBackground(ctx, width, paintH, config);
    if (markings) drawFieldMarkings(ctx, width, paintH, config);
  }, [width, height, paintH, config, markings, maxDpr, painter]);
  // Painted once per size/prop change; the hook repaints after the browser
  // drops the canvas pixels in the background (context loss, app resume).
  useCanvasRepaint(ref, paint);
  useEffect(() => {
    paint();
  }, [paint]);
  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      style={{ position: 'absolute', inset: 0, width, height, display: 'block' }}
    />
  );
}

/** The path of an arrow in pixels, and the direction it arrives in (for the head). */
export function arrowGeometry(a: GeometryArrow, px: (p: Point) => Point, unit: number, shorten: number, startGap?: number) {
  const [x1, y1] = px(a.from);
  const [x2raw, y2raw] = px(a.to);
  const len = Math.hypot(x2raw - x1, y2raw - y1) || 1;
  // Stop short of a disc at the far end so the head is not hidden under it.
  const cut = Math.min(shorten, len * 0.35);
  const ux = (x2raw - x1) / len;
  const uy = (y2raw - y1) / len;
  const x2 = x2raw - ux * cut;
  const y2 = y2raw - uy * cut;
  // Start just off the disc it leaves from.
  // (`startGap`: how far off it starts, when that differs from the end's gap; the Pelikirja's marks.)
  const start = a.fromId ? Math.min(startGap ?? shorten * 0.9, len * 0.3) : 0;
  const sx = x1 + ux * start;
  const sy = y1 + uy * start;

  if (a.kind === 'drib') {
    // Zigzag, then a straight lead-in for the head.
    const total = Math.hypot(x2 - sx, y2 - sy);
    const lead = Math.min(total * 0.25, unit * 3.2);
    const zig = total - lead;
    const wave = unit * 2.4;
    const amp = unit * 0.9;
    const n = Math.max(2, Math.round(zig / wave));
    const nx = -uy;
    const ny = ux;
    let d = `M${sx.toFixed(1)} ${sy.toFixed(1)}`;
    for (let i = 1; i <= n; i++) {
      const t = (i / n) * zig;
      const s = i === n ? 0 : i % 2 === 1 ? amp : -amp;
      d += ` L${(sx + ux * t + nx * s).toFixed(1)} ${(sy + uy * t + ny * s).toFixed(1)}`;
    }
    d += ` L${x2.toFixed(1)} ${y2.toFixed(1)}`;
    return { d, end: [x2, y2] as Point, dir: [ux, uy] as Point, mid: [(sx + x2) / 2, (sy + y2) / 2] as Point };
  }

  if (a.bend !== 0) {
    // The same curve a player follows (planMotion): the quadratic over the
    // FULL chord, then the piece between the two shortened ends (blossoming),
    // so the drawn arrow lies exactly on the path the disc travels.
    const p0: Point = [x1, y1];
    const p1: Point = [x2raw, y2raw];
    const c = bendControl(p0, p1, a.bend);
    const t0 = start / len;
    const t1 = 1 - cut / len;
    const blossom = (u: number, v: number): Point => [
      (1 - u) * (1 - v) * p0[0] + (u * (1 - v) + v * (1 - u)) * c[0] + u * v * p1[0],
      (1 - u) * (1 - v) * p0[1] + (u * (1 - v) + v * (1 - u)) * c[1] + u * v * p1[1],
    ];
    const s0 = blossom(t0, t0);
    const q = blossom(t0, t1);
    const e = blossom(t1, t1);
    const tx = e[0] - q[0];
    const ty = e[1] - q[1];
    const tl = Math.hypot(tx, ty) || 1;
    return {
      d: `M${s0[0].toFixed(1)} ${s0[1].toFixed(1)} Q${q[0].toFixed(1)} ${q[1].toFixed(1)} ${e[0].toFixed(1)} ${e[1].toFixed(1)}`,
      end: e,
      dir: [tx / tl, ty / tl] as Point,
      mid: quadPoint(s0, q, e, 0.5),
    };
  }

  return {
    d: `M${sx.toFixed(1)} ${sy.toFixed(1)} L${x2.toFixed(1)} ${y2.toFixed(1)}`,
    end: [x2, y2] as Point,
    dir: [ux, uy] as Point,
    mid: [(sx + x2) / 2, (sy + y2) / 2] as Point,
  };
}

export function headPath(end: Point, dir: Point, size: number): string {
  const [ex, ey] = end;
  const [dx, dy] = dir;
  const bx = ex - dx * size;
  const by = ey - dy * size;
  const w = size * 0.62;
  return `M${ex.toFixed(1)} ${ey.toFixed(1)} L${(bx - dy * w).toFixed(1)} ${(by + dx * w).toFixed(1)} L${(bx + dy * w).toFixed(1)} ${(by - dx * w).toFixed(1)} Z`;
}
