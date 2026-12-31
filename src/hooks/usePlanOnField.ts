'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  advancePlanProgress,
  buildPlanLayer,
  skipPlannedTime,
  unskipPlannedTime,
  forgetMade,
  hasTurnsLeft,
  noteMade,
  PLANNED_WARNING_SECONDS,
  type PlanLayer,
  type PlanLayerInput,
  type PlanProgress,
  type PlanTurnStatus,
} from '@/utils/playtimePlanner/planLayer';
import { NO_PROMPT, planPrompt, type PlanPrompt } from '@/utils/playtimePlanner/planPrompt';
import {
  readFieldPlanMemory,
  writeFieldPlanMemory,
  type FieldPlanMemory,
} from '@/utils/playtimePlanner/fieldPlanMemory';
import type { PlannedGameSub } from '@/utils/playtimePlanner/gameSubs';
import type { Player } from '@/types';

const NO_SUBS: readonly PlannedGameSub[] = [];

/** A bench player's next planned change. */
export interface BenchTurn {
  /** Whole minutes from kick-off. */
  minute: number;
  status: PlanTurnStatus;
}

interface StoredMemory {
  gameId: string | null;
  memory: FieldPlanMemory;
  /** Differs from what is on the device, so it is written there. */
  changed: boolean;
}

export interface UsePlanOnFieldInput extends Omit<PlanLayerInput, 'subs' | 'progress' | 'roster'> {
  /** The saved game; null when there is none. */
  gameId: string | null;
  /** The game's planned changes; undefined while they load. */
  subs: readonly PlannedGameSub[] | undefined;
  /** Names of everyone in the club, on a disc or not. */
  roster: readonly Player[];
  /**
   * False where the plan has nothing to say: a finished match, and while the
   * discs and the clock on screen are not this game's yet.
   */
  enabled: boolean;
  /** The tactics board covers the field: nothing of the plan is drawn. */
  onTacticsBoard: boolean;
}

export interface UsePlanOnFieldResult {
  /** The match has changes left to show, so the switch is offered. */
  available: boolean;
  /** The changes are switched on. */
  on: boolean;
  /** What to draw: the layer while it is on, otherwise nothing. */
  layer: PlanLayer | undefined;
  toggle: () => void;
  /**
   * The same open changes for the timer: its change card and the clock's
   * colour. Not affected by the field's switch.
   */
  prompt: PlanPrompt;
  /**
   * Incoming player id -> the position of their first open change: the tag of a
   * waiting disc. Same Map until an entry changes.
   */
  waitingPositions: ReadonlyMap<string, string>;
  /**
   * Incoming player id -> their first open change, in the order they come on:
   * the minute on a waiting disc. Not affected by the field's switch. Same Map
   * until an entry changes.
   */
  benchTurns: ReadonlyMap<string, BenchTurn>;
  /** "Ohita": one planned moment is not made... */
  skipTime: (timeSeconds: number) => void;
  /** ...or that was undone. */
  unskipTime: (timeSeconds: number) => void;
  /** These changes were just carried out on the field... */
  markMade: (subIds: readonly string[]) => void;
  /** ...or that was undone. */
  unmarkMade: (subIds: readonly string[]) => void;
}

/**
 * What has become of the match's planned changes, for the field and the timer
 * alike, and the coach's switch for the field. On by default whenever there is
 * something to show; switched off, it stays off for that match
 * (fieldPlanMemory). The rules are in planLayer.
 */
export function usePlanOnField({
  gameId,
  subs = NO_SUBS,
  enabled,
  onTacticsBoard,
  players,
  roster,
  formationSnapPoints,
  squadIds,
  elapsedSeconds,
  started,
  inExtraTime,
}: UsePlanOnFieldInput): UsePlanOnFieldResult {
  const [stored, setStored] = useState<StoredMemory>(() => ({
    gameId,
    memory: readFieldPlanMemory(gameId),
    changed: false,
  }));
  let memory = stored.memory;
  if (stored.gameId !== gameId) {
    memory = readFieldPlanMemory(gameId);
    setStored({ gameId, memory, changed: false });
  }

  // Keyed on how many boundaries (a planned second, and a minute before it) the
  // clock has reached, not on every second. What that means for each rule of
  // planLayer that reads the clock:
  //  - boundary-only, so never stale: planned / next / late, "the next change of
  //    the position is due", and which step a position is at.
  //  - marks (made, skipped, broughtOn) count once the clock has reached the
  //    second they were noted at. A new mark is in the keys, so it is read with
  //    the clock of its own moment.
  //  - exact seconds: undo or return (sinceMade < untilReturn) and the 60 s of
  //    BROUGHT_ON_UNDO_SECONDS. Both judge a MOVE of a disc, and `players` is in
  //    the keys, so they too run with the clock of that move.
  // A new rule that must react to a second of its own needs a boundary here.
  const { confirmed: skippedTimes, made: madeTimes } = memory.progress;
  const clockStep = useMemo(
    () =>
      subs.reduce(
        (n, { timeSeconds }) =>
          n + Number(timeSeconds - PLANNED_WARNING_SECONDS <= elapsedSeconds) + Number(timeSeconds <= elapsedSeconds),
        0,
      ),
    [subs, elapsedSeconds],
  );
  const input = useMemo<PlanLayerInput>(
    () => ({ subs, players, roster, formationSnapPoints, squadIds, elapsedSeconds, started, inExtraTime }),
    // elapsedSeconds is read through clockStep (see above).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [subs, players, roster, formationSnapPoints, squadIds, clockStep, skippedTimes, madeTimes, started, inExtraTime],
  );
  const progress = useMemo(
    () => (enabled ? advancePlanProgress(memory.progress, input) : memory.progress),
    [enabled, memory.progress, input],
  );
  if (progress !== memory.progress) {
    memory = { ...memory, progress };
    setStored({ gameId, memory, changed: true });
  }
  const layer = useMemo(() => buildPlanLayer({ ...input, progress }), [input, progress]);

  useEffect(() => {
    if (stored.changed && stored.gameId) writeFieldPlanMemory(stored.gameId, stored.memory);
  }, [stored]);

  const update = useCallback(
    (change: (memory: FieldPlanMemory) => FieldPlanMemory) =>
      setStored((prev) => (prev.gameId === gameId ? { gameId, memory: change(prev.memory), changed: true } : prev)),
    [gameId],
  );
  const toggle = useCallback(() => update((m) => ({ ...m, hidden: !m.hidden })), [update]);
  const updateProgress = useCallback(
    (change: (progress: PlanProgress) => PlanProgress) => update((m) => ({ ...m, progress: change(m.progress) })),
    [update],
  );
  const skipTime = useCallback(
    (timeSeconds: number) => updateProgress((p) => skipPlannedTime(p, subs, timeSeconds, elapsedSeconds)),
    [updateProgress, subs, elapsedSeconds],
  );
  const unskipTime = useCallback(
    (timeSeconds: number) => updateProgress((p) => unskipPlannedTime(p, timeSeconds)),
    [updateProgress],
  );
  const markMade = useCallback(
    (subIds: readonly string[]) => updateProgress((p) => noteMade(p, subIds, elapsedSeconds)),
    [updateProgress, elapsedSeconds],
  );
  const unmarkMade = useCallback(
    (subIds: readonly string[]) => updateProgress((p) => forgetMade(p, subIds)),
    [updateProgress],
  );

  const prompt = useMemo(() => (enabled ? planPrompt(layer.groups, roster) : NO_PROMPT), [enabled, layer, roster]);

  // Keyed by content, not identity: rebuilt only when a tag really changes, so
  // the field does not repaint for nothing.
  const waitingKey = layer.positions
    .flatMap((p) => p.turns.map((turn) => ({ ...turn, label: p.positionLabel })))
    .sort((a, b) => a.timeSeconds - b.timeSeconds)
    .map((turn) => `${turn.inPlayerId}\u0000${turn.label}`)
    .join('\u0001');
  const waitingPositions = useMemo<ReadonlyMap<string, string>>(() => {
    const labels = new Map<string, string>();
    for (const entry of waitingKey ? waitingKey.split('\u0001') : []) {
      const [id, label] = entry.split('\u0000');
      if (!labels.has(id)) labels.set(id, label);
    }
    return labels;
  }, [waitingKey]);

  // From the same groups as the timer's card, so also a change with no position
  // on the field. Keyed by content like waitingPositions.
  const planIndex = useMemo(() => new Map(subs.map((s, i) => [s.id, i])), [subs]);
  const benchKey = layer.groups
    .flatMap((g) =>
      [...g.changes]
        .sort((a, b) => planIndex.get(a.id)! - planIndex.get(b.id)!)
        .map((c) => [c.inPlayerId, Math.round(g.timeSeconds / 60), g.status].join('\u0000')),
    )
    .join('\u0001');
  const benchTurns = useMemo<ReadonlyMap<string, BenchTurn>>(() => {
    const turns = new Map<string, BenchTurn>();
    for (const entry of benchKey ? benchKey.split('\u0001') : []) {
      const [id, minute, status] = entry.split('\u0000');
      if (!turns.has(id)) turns.set(id, { minute: Number(minute), status: status as PlanTurnStatus });
    }
    return turns;
  }, [benchKey]);

  const available = enabled && !onTacticsBoard && hasTurnsLeft(layer);
  const on = available && !memory.hidden;
  return {
    available,
    on,
    layer: on ? layer : undefined,
    toggle,
    prompt,
    waitingPositions,
    benchTurns,
    skipTime,
    unskipTime,
    markMade,
    unmarkMade,
  };
}

export default usePlanOnField;
