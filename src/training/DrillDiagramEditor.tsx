'use client';

import React, { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiArrowUturnLeft, HiOutlineTrash, HiOutlineCursorArrowRays } from 'react-icons/hi2';
import type { GameType } from '@/types/game';
import DrillDiagramBoard, { TEAM_A, TEAM_B } from './DrillDiagramBoard';
import {
  DIAGRAM_TOOLS,
  countDiagram,
  diagramAspect,
  diagramEditorReducer,
  hitTest,
  initialEditorState,
  isArrowTool,
  isDiagramEmpty,
  snapToPlayer,
  toDiagramPoint,
  type DiagramTool,
} from './diagram';
import type { DrillDiagram, DrillDiagramArea } from './types';

/**
 * The drill diagram editor: SELECT-AND-PLACE, never drag (plan section 5).
 * Pick a tool, tap the board. Placing tools stay on, so six players are six
 * taps; arrows take a start tap and an end tap (an end on a player snaps to
 * it); the select tool picks an item, then a tap on the board moves it there,
 * or "Delete" removes it. Undo steps back through every change; Clear empties
 * the board (and can be undone).
 *
 * Keyboard: the board is focusable; Enter / Space taps its centre with the
 * current tool, so every tool works without a pointer.
 */

/** The areas offered (quarter is kept for stored data but not offered). */
const AREAS: DrillDiagramArea[] = ['half', 'full', 'grid'];

/** Minimum tap target radius in pixels (44 px across). */
const HIT_RADIUS = 22;

function ToolIcon({ tool }: { tool: DiagramTool }) {
  const common = { width: 26, height: 26, viewBox: '0 0 26 26', 'aria-hidden': true } as const;
  switch (tool) {
    case 'select':
      return <HiOutlineCursorArrowRays className="h-[26px] w-[26px]" aria-hidden="true" />;
    case 'playerA':
    case 'playerB':
      return (
        <svg {...common}>
          <circle cx={13} cy={13} r={9} fill={tool === 'playerA' ? TEAM_A : TEAM_B} stroke="#0f172a" strokeOpacity={0.5} strokeWidth={1.5} />
        </svg>
      );
    case 'cone':
      return (
        <svg {...common}>
          <path d="M13 4 L21 20 L5 20 Z" fill="#ff8f1a" stroke="#fff" strokeWidth={1.5} strokeLinejoin="round" />
        </svg>
      );
    case 'goal_small':
      return (
        <svg {...common}>
          <rect x={3} y={9} width={20} height={8} rx={1.5} fill="rgba(255,255,255,0.15)" stroke="#fff" strokeWidth={2} />
        </svg>
      );
    case 'ball':
      return (
        <svg {...common}>
          <circle cx={13} cy={13} r={7} fill="#fff" stroke="#0f172a" strokeWidth={2} />
        </svg>
      );
    case 'pass':
      return (
        <svg {...common}>
          <path d="M4 20 L19 7" stroke="#fff" strokeWidth={2.2} strokeLinecap="round" />
          <path d="M22 4 L14.5 7 L19 11.5 Z" fill="#fff" />
        </svg>
      );
    case 'run':
      return (
        <svg {...common}>
          <path d="M4 20 L19 7" stroke="#ffd27a" strokeWidth={2.2} strokeLinecap="round" strokeDasharray="3.5 3" />
          <path d="M22 4 L14.5 7 L19 11.5 Z" fill="#ffd27a" />
        </svg>
      );
    case 'drib':
      return (
        <svg {...common}>
          <path d="M4 20 L7 14 L10 18 L13 12 L16 15 L19 8" fill="none" stroke="#fff" strokeWidth={1.8} strokeLinejoin="round" />
          <path d="M22 4 L15 7 L19.5 11 Z" fill="#fff" />
        </svg>
      );
  }
}

interface DrillDiagramEditorProps {
  value: DrillDiagram | null;
  gameType?: GameType;
  onChange: (diagram: DrillDiagram | null) => void;
}

export default function DrillDiagramEditor({ value, gameType = 'soccer', onChange }: DrillDiagramEditorProps) {
  const { t } = useTranslation();
  const [state, dispatch] = useReducer(diagramEditorReducer, value, initialEditorState);
  const { diagram, tool, selected, arrowStart, full, past } = state;

  // Report every change up (an empty board is stored as "no diagram").
  const onChangeRef = useRef(onChange);
  useLayoutEffect(() => {
    onChangeRef.current = onChange;
  });
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    onChangeRef.current(isDiagramEmpty(diagram) ? null : diagram);
  }, [diagram]);

  // Board size: the container's width, but never taller than about half the screen.
  const wrapRef = useRef<HTMLDivElement>(null);
  const [containerW, setContainerW] = useState(0);
  const [viewportH, setViewportH] = useState(typeof window !== 'undefined' ? window.innerHeight : 800);
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      setContainerW(el.clientWidth);
      setViewportH(window.innerHeight);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const aspect = diagramAspect(diagram.area);
  const width = Math.max(200, Math.floor(Math.min(containerW > 0 ? containerW : 340, viewportH * 0.52 * aspect)));

  const tapAt = useCallback(
    (x: number, y: number, w: number, h: number) => {
      const at = toDiagramPoint(x, y, w, h);
      const hit = tool === 'select' ? hitTest(diagram, at, w, h, HIT_RADIUS) : null;
      const snap = isArrowTool(tool) ? snapToPlayer(diagram, at, w, h, HIT_RADIUS) : undefined;
      dispatch({ type: 'tap', at, hit, snap });
    },
    [diagram, tool],
  );

  const onBoardKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    const h = Math.round(width / aspect);
    // A second Enter for an arrow ends it a little up the board.
    const y = isArrowTool(tool) && arrowStart ? h * 0.25 : h / 2;
    tapAt(width / 2, y, width, h);
  };

  const counts = countDiagram(diagram);
  const summary = t('training.diagram.summary', '{{players}} players, {{cones}} cones, {{goals}} goals, {{balls}} balls, {{arrows}} arrows', {
    players: counts.playersA + counts.playersB,
    cones: counts.cones,
    goals: counts.goals,
    balls: counts.balls,
    arrows: counts.arrows,
  });

  const toolLabel = (k: DiagramTool) => t(`training.diagram.tool.${k}`, TOOL_FALLBACK[k]);

  let hint: string;
  if (full) hint = t('training.diagram.hintFull', 'The board is full for this item.');
  else if (tool === 'select') {
    hint = selected
      ? t('training.diagram.hintMove', 'Tap a new spot to move it, or delete it.')
      : t('training.diagram.hintSelect', 'Tap an item to select it.');
  } else if (isArrowTool(tool)) {
    hint = arrowStart
      ? t('training.diagram.hintArrowEnd', 'Tap where the arrow ends.')
      : t('training.diagram.hintArrowStart', 'Tap where the arrow starts.');
  } else {
    hint = t('training.diagram.hintPlace', 'Tap the field to place: {{tool}}', { tool: toolLabel(tool) });
  }

  return (
    <div className="flex flex-col gap-3" data-testid="drill-diagram-editor">
      {/* Area */}
      <div role="group" aria-label={t('training.diagram.area', 'Area')} className="flex gap-1 self-start rounded-full bg-surface p-1">
        {AREAS.map((a) => {
          const on = diagram.area === a;
          return (
            <button
              key={a}
              type="button"
              aria-pressed={on}
              onClick={() => dispatch({ type: 'area', area: a })}
              className={`h-10 rounded-full px-4 text-[14px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action ${
                on ? 's1-seg-on text-ink' : 'text-ink-3 hover:text-ink-2'
              }`}
            >
              {t(`training.diagram.areaName.${a}`, AREA_FALLBACK[a])}
            </button>
          );
        })}
      </div>

      {/* Board */}
      <div ref={wrapRef} className="flex w-full justify-center">
        <div
          tabIndex={0}
          onKeyDown={onBoardKey}
          aria-describedby="drill-diagram-hint"
          aria-label={t('training.diagram.boardLabel', 'Drill diagram: {{summary}}', { summary })}
          role="application"
          className="rounded-[16px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
        >
          <DrillDiagramBoard
            diagram={diagram}
            width={width}
            gameType={gameType}
            selected={selected}
            arrowStart={arrowStart}
            onTapPx={tapAt}
            ariaLabel={summary}
          />
        </div>
      </div>

      <p id="drill-diagram-hint" aria-live="polite" className={`min-h-[20px] text-center text-[14px] ${full ? 'text-loss' : 'text-ink-2'}`} data-testid="drill-diagram-hint">
        {hint}
      </p>

      {/* Tools */}
      <div role="toolbar" aria-label={t('training.diagram.tools', 'Tools')} className="grid grid-cols-5 gap-1.5">
        {DIAGRAM_TOOLS.map((k) => {
          const on = tool === k;
          return (
            <button
              key={k}
              type="button"
              aria-pressed={on}
              onClick={() => dispatch({ type: 'tool', tool: k })}
              data-testid={`diagram-tool-${k}`}
              className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 rounded-[14px] px-1 py-1.5 text-[11.5px] font-semibold leading-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action ${
                on ? 'bg-surface-2 text-ink ring-2 ring-action' : 's1-raised text-ink-2'
              }`}
            >
              <ToolIcon tool={k} />
              <span className="line-clamp-2 max-w-full break-words text-center">{toolLabel(k)}</span>
            </button>
          );
        })}
        {/* Undo in the toolbar's free tenth slot: always within reach. */}
        <button
          type="button"
          onClick={() => dispatch({ type: 'undo' })}
          disabled={past.length === 0}
          data-testid="diagram-undo"
          className="s1-raised flex min-h-[56px] flex-col items-center justify-center gap-0.5 rounded-[14px] px-1 py-1.5 text-[11.5px] font-semibold text-ink-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action disabled:opacity-35"
        >
          <HiArrowUturnLeft className="h-[22px] w-[22px]" aria-hidden="true" />
          <span>{t('training.diagram.undo', 'Undo')}</span>
        </button>
      </div>

      <div className="flex gap-2">
        {selected && (
          <button
            type="button"
            onClick={() => dispatch({ type: 'deleteSelected' })}
            data-testid="diagram-delete"
            className="flex h-11 flex-1 items-center justify-center gap-2 rounded-full bg-loss/15 px-4 text-[15px] font-semibold text-loss focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
          >
            <HiOutlineTrash className="h-5 w-5" aria-hidden="true" />
            {t('training.diagram.deleteItem', 'Delete')}
          </button>
        )}
        <button
          type="button"
          onClick={() => dispatch({ type: 'clear' })}
          disabled={isDiagramEmpty(diagram)}
          data-testid="diagram-clear"
          className="s1-ghost h-11 flex-1 rounded-full px-4 text-[15px] font-semibold text-ink-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action disabled:opacity-35"
        >
          {t('training.diagram.clear', 'Clear')}
        </button>
      </div>
    </div>
  );
}

const TOOL_FALLBACK: Record<DiagramTool, string> = {
  select: 'Select',
  playerA: 'Team A',
  playerB: 'Team B',
  cone: 'Cone',
  goal_small: 'Goal',
  ball: 'Ball',
  pass: 'Pass',
  run: 'Run',
  drib: 'Dribble',
};

const AREA_FALLBACK: Record<DrillDiagramArea, string> = {
  full: 'Full pitch',
  half: 'Half',
  quarter: 'Quarter',
  grid: 'Grid',
};
