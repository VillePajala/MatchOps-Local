'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  advancePlanProgress,
  buildPlanLayer,
  confirmPlannedTime,
  hasTurnsLeft,
  type PlanLayer,
  type PlanLayerInput,
} from '@/utils/playtimePlanner/planLayer';
import {
  readFieldPlanMemory,
  writeFieldPlanMemory,
  type FieldPlanMemory,
} from '@/utils/playtimePlanner/fieldPlanMemory';
import type { PlannedGameSub } from '@/utils/playtimePlanner/gameSubs';

const NO_SUBS: readonly PlannedGameSub[] = [];

interface StoredMemory {
  gameId: string | null;
  memory: FieldPlanMemory;
  /** Differs from what is on the device, so it is written there. */
  changed: boolean;
}

export interface UsePlanOnFieldInput extends Omit<PlanLayerInput, 'subs' | 'progress'> {
  /** The saved game; null when there is none. */
  gameId: string | null;
  /** The game's planned changes; undefined while they load. */
  subs: readonly PlannedGameSub[] | undefined;
  /** False where the plan never belongs: the tactics board and a finished match. */
  enabled: boolean;
}

export interface UsePlanOnFieldResult {
  /** The match has changes left to show, so the switch is offered. */
  available: boolean;
  /** The changes are switched on. */
  on: boolean;
  /** What to draw: the layer while it is on, otherwise nothing. */
  layer: PlanLayer | undefined;
  toggle: () => void;
  /** The coach confirmed (or, with false, took back) one planned moment in the timer view. */
  confirmTime: (timeSeconds: number, confirmed?: boolean) => void;
}

/**
 * The plan's changes on the match field: what shows, and the coach's switch.
 * On by default whenever there is something to show; switched off, it stays
 * off for that match (fieldPlanMemory). The rules are in planLayer.
 */
export function usePlanOnField({
  gameId,
  subs = NO_SUBS,
  enabled,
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

  // Nothing changes between two planned minutes, so everything below is keyed
  // on how many the clock has reached and passed, not on every second. A
  // confirmation carries the clock it was given at, so it reads the clock too.
  const { confirmed: confirmedTimes } = memory.progress;
  const clockStep = useMemo(
    () => subs.reduce((n, s) => n + Number(s.timeSeconds <= elapsedSeconds) + Number(s.timeSeconds < elapsedSeconds), 0),
    [subs, elapsedSeconds],
  );
  const input = useMemo<PlanLayerInput>(
    () => ({ subs, players, roster, formationSnapPoints, squadIds, elapsedSeconds, started, inExtraTime }),
    // elapsedSeconds is read through clockStep (see above).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [subs, players, roster, formationSnapPoints, squadIds, clockStep, confirmedTimes, started, inExtraTime],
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
  const confirmTime = useCallback(
    (timeSeconds: number, confirmed = true) =>
      update((m) => ({ ...m, progress: confirmPlannedTime(m.progress, timeSeconds, elapsedSeconds, confirmed) })),
    [update, elapsedSeconds],
  );

  const available = enabled && hasTurnsLeft(layer);
  const on = available && !memory.hidden;
  return { available, on, layer: on ? layer : undefined, toggle, confirmTime };
}

export default usePlanOnField;
