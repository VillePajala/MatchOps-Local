'use client';

import React, { memo, useId, useLayoutEffect, useRef, useState } from 'react';
import { getFieldConfig } from '@/config/fieldConfigs';
import { ARROW_STYLE, GrassCanvas, arrowGeometry, discRadii, headPath } from '@/playbook/PlaybookPitch';
import { PITCH_LENGTH, PITCH_WIDTH } from '@/playbook/types';
import type { GameType } from '@/types/game';
import { diagramAspect, sameRef, type DiagramItemRef, type DiagramPoint } from './diagram';
import type { DrillDiagram } from './types';

/**
 * A drill diagram drawn on the match view's grass (the Pelikirja board's
 * canvas and arrow drawing, src/playbook/PlaybookPitch.tsx - no third pitch
 * renderer): players of two teams, cones, small goals, balls, pass / run /
 * dribble arrows and rectangle zones, in pixel space so discs stay round.
 *
 * `still` draws a small, static picture (library cards). Otherwise a tap on
 * the board is reported in board pixels (`onTapPx`); the editor turns it into
 * diagram coordinates and decides what it means (select-and-place, never drag).
 */

export const TEAM_A = '#ffb224';
export const TEAM_B = '#5aa9ff';
const NEUTRAL = '#ffffff';
const NAVY = '#0f172a';
const CONE = '#ff8f1a';
const ZONE_FILL = 'rgba(255,178,36,0.14)';
const ZONE_STROKE = 'rgba(255,178,36,0.7)';

interface DrillDiagramBoardProps {
  diagram: DrillDiagram;
  width: number;
  gameType?: GameType;
  still?: boolean;
  selected?: DiagramItemRef | null;
  /** An arrow tool's first tap, drawn as a marker until the second. */
  arrowStart?: DiagramPoint | null;
  onTapPx?: (x: number, y: number, width: number, height: number) => void;
  /** Accessible description of the board (the editor passes the item counts). */
  ariaLabel?: string;
}

/** The board's height for a width: the area's aspect (a half pitch is wider than long). */
export const boardHeight = (diagram: Pick<DrillDiagram, 'area'>, width: number): number =>
  Math.round(width / diagramAspect(diagram.area));

function DrillDiagramBoard({
  diagram,
  width: W,
  gameType = 'soccer',
  still = false,
  selected = null,
  arrowStart = null,
  onTapPx,
  ariaLabel,
}: DrillDiagramBoardProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const H = boardHeight(diagram, W);
  const unit = W / 100;
  const { r: rFull } = discRadii(W, { still });
  // Drill boards hold more players than a match: a touch smaller than the Pelikirja disc.
  const r = still ? rFull * 0.85 : Math.max(12, rFull * 0.72);
  const px = (p: DiagramPoint): DiagramPoint => [(p[0] / PITCH_WIDTH) * W, (p[1] / PITCH_LENGTH) * H];
  const lineBase = still ? Math.max(1, W * 0.008) : Math.max(2, W * 0.0062);
  const config = getFieldConfig(gameType);
  const markings = diagram.area === 'full' || diagram.area === 'half';
  const isSel = (ref: DiagramItemRef) => sameRef(ref, selected);

  const ring = (key: string) => (
    <circle
      key={key}
      r={r + Math.max(4, r * 0.3)}
      fill="rgba(255,178,36,0.2)"
      stroke={TEAM_A}
      strokeWidth={Math.max(2.5, r * 0.16)}
      data-testid="diagram-selected"
    />
  );

  return (
    <div
      className="relative overflow-hidden"
      style={{ width: W, height: H, borderRadius: still ? 10 : 16 }}
      data-testid={still ? 'drill-diagram-thumb' : 'drill-diagram-board'}
      data-area={diagram.area}
    >
      <GrassCanvas width={W} height={H} config={config} markings={markings} fullHeight={diagram.area === 'half' ? H * 2 : undefined} />
      <svg
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        style={{ position: 'absolute', inset: 0, touchAction: 'manipulation' }}
        role={still ? undefined : 'img'}
        aria-label={still ? undefined : ariaLabel}
        aria-hidden={still ? true : undefined}
        onClick={
          onTapPx
            ? (e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                onTapPx(e.clientX - rect.left, e.clientY - rect.top, rect.width || W, rect.height || H);
              }
            : undefined
        }
        cursor={onTapPx ? 'crosshair' : undefined}
      >
        {diagram.zones.map((z, i) => {
          const [x, y] = px([z.x, z.y]);
          const [x2, y2] = px([z.x + z.w, z.y + z.h]);
          return (
            <rect
              key={`z${i}`}
              x={x}
              y={y}
              width={x2 - x}
              height={y2 - y}
              rx={unit * 1.5}
              fill={ZONE_FILL}
              stroke={ZONE_STROKE}
              strokeWidth={Math.max(1.2, unit * 0.32)}
              strokeDasharray={`${unit * 1.2} ${unit * 0.9}`}
            />
          );
        })}

        {diagram.arrows.map((a, i) => {
          const style = ARROW_STYLE[a.kind];
          const sw = lineBase * style.width * (isSel({ list: 'arrows', index: i }) ? 1.6 : 1);
          const g = arrowGeometry({ kind: a.kind, from: a.from, to: a.to, bend: 0 }, px, unit, r * 0.35);
          const head = still ? Math.max(3.5, sw * 3.1) : Math.max(8, sw * 3.1);
          const dash = style.dash ? style.dash.split(' ').map((v) => Number(v) * sw).join(' ') : undefined;
          const selectedArrow = isSel({ list: 'arrows', index: i });
          return (
            <g key={`a${i}`} data-arrow-kind={a.kind} data-testid="diagram-arrow">
              <path d={g.d} fill="none" stroke="rgba(15,23,42,0.28)" strokeWidth={sw + 2} strokeDasharray={dash} strokeLinecap="round" strokeLinejoin="round" transform="translate(0 1)" />
              <path d={g.d} fill="none" stroke={selectedArrow ? TEAM_A : style.color} strokeWidth={sw} strokeDasharray={dash} strokeLinecap="round" strokeLinejoin="round" />
              <path d={headPath(g.end, g.dir, head)} fill={selectedArrow ? TEAM_A : style.color} stroke="rgba(15,23,42,0.25)" strokeWidth={1} strokeLinejoin="round" />
            </g>
          );
        })}

        {diagram.objects.map((o, i) => {
          const [x, y] = px([o.x, o.y]);
          const sel = isSel({ list: 'objects', index: i });
          let shape: React.ReactNode;
          if (o.type === 'cone') {
            const s = r * 0.62;
            shape = (
              <path
                d={`M0 ${-s} L${s * 0.9} ${s * 0.65} L${-s * 0.9} ${s * 0.65} Z`}
                fill={o.color ?? CONE}
                stroke="#fff"
                strokeWidth={still ? 0.8 : 1.5}
                strokeLinejoin="round"
              />
            );
          } else if (o.type === 'goal_small') {
            const w = r * 2.4;
            const h = r * 0.9;
            shape = (
              <g>
                <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={2} fill={`url(#dg-net-${uid})`} stroke="#fff" strokeWidth={still ? 1 : 2.5} />
              </g>
            );
          } else {
            const br = still ? Math.max(2.2, r * 0.42) : Math.max(5.5, r * 0.4);
            shape = (
              <g>
                <circle r={br} cy={1.5} fill="rgba(0,0,0,0.35)" />
                <circle r={br} fill="#fff" stroke={NAVY} strokeWidth={Math.max(1.2, br * 0.28)} />
              </g>
            );
          }
          return (
            <g key={`o${i}`} transform={`translate(${x.toFixed(1)} ${y.toFixed(1)})`} data-object={o.type} data-testid="diagram-object">
              {sel && ring('sel')}
              {shape}
            </g>
          );
        })}

        {diagram.players.map((p, i) => {
          const [x, y] = px([p.x, p.y]);
          const fill = p.side === 'A' ? TEAM_A : p.side === 'B' ? TEAM_B : NEUTRAL;
          return (
            <g key={p.id} transform={`translate(${x.toFixed(1)} ${y.toFixed(1)})`} data-side={p.side} data-testid="diagram-player">
              {isSel({ list: 'players', index: i }) && ring('sel')}
              {!still && <circle r={r} cy={r * 0.14} fill="rgba(0,0,0,0.35)" style={{ filter: 'blur(2px)' }} />}
              <circle r={r} fill={fill} stroke={NAVY} strokeOpacity={0.55} strokeWidth={still ? 0.8 : 1.5} />
              {p.label && !still && (
                <text
                  textAnchor="middle"
                  dominantBaseline="central"
                  y={0.5}
                  fill={NAVY}
                  style={{ font: `700 ${(r * 0.9).toFixed(1)}px var(--font-barlow-condensed), 'Barlow Condensed', 'Arial Narrow', sans-serif` }}
                >
                  {p.label}
                </text>
              )}
            </g>
          );
        })}

        {arrowStart && (
          <g transform={`translate(${px(arrowStart)[0].toFixed(1)} ${px(arrowStart)[1].toFixed(1)})`} data-testid="diagram-arrow-start">
            <circle r={Math.max(7, r * 0.5)} fill="rgba(255,255,255,0.25)" stroke="#fff" strokeWidth={2} strokeDasharray="3 3" />
            <circle r={3} fill="#fff" />
          </g>
        )}

        <defs>
          <pattern id={`dg-net-${uid}`} width={4} height={4} patternUnits="userSpaceOnUse">
            <rect width={4} height={4} fill="rgba(255,255,255,0.18)" />
            <path d="M0 0 L4 4 M4 0 L0 4" stroke="rgba(255,255,255,0.55)" strokeWidth={0.6} />
          </pattern>
        </defs>
      </svg>
    </div>
  );
}

export default memo(DrillDiagramBoard);

/** A still diagram that fills its container's width (library cards). */
export const DrillDiagramThumb = memo(function DrillDiagramThumb({
  diagram,
  gameType,
  fallbackWidth = 120,
}: {
  diagram: DrillDiagram;
  gameType?: GameType;
  fallbackWidth?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setW(el.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const width = Math.floor(w > 0 ? w : fallbackWidth);
  return (
    <div ref={ref} className="w-full" aria-hidden="true">
      <DrillDiagramBoard diagram={diagram} width={width} gameType={gameType} still />
    </div>
  );
});
