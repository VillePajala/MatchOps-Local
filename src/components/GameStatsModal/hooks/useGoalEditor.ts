/**
 * Hook for managing goal event editing state and logic
 * Handles edit mode, validation, and save/cancel operations
 */

import { useState, useRef } from 'react';
import { GameEvent } from '@/types';
import { TFunction } from 'i18next';
import logger from '@/utils/logger';
import { isUntimedEvent } from '@/utils/goalTiming';

interface UseGoalEditorParams {
  gameEvents: GameEvent[];
  onUpdateGameEvent?: (updatedEvent: GameEvent) => void;
  onDeleteGameEvent?: (goalId: string) => void | Promise<boolean>;
  setLocalGameEvents: React.Dispatch<React.SetStateAction<GameEvent[]>>;
  setIsEditingNotes: (editing: boolean) => void;
  t: TFunction;
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
}

interface UseGoalEditorResult {
  editingGoalId: string | null;
  editGoalTime: string;
  editGoalScorerId: string;
  editGoalAssisterId: string | undefined;
  goalTimeInputRef: React.RefObject<HTMLInputElement | null>;
  handleStartEditGoal: (goal: GameEvent) => void;
  handleCancelEditGoal: () => void;
  handleSaveEditGoal: () => void;
  handleGoalEditKeyDown: (event: React.KeyboardEvent) => void;
  triggerDeleteEvent: (goalId: string) => void;
  confirmDeleteEvent: () => Promise<void>;
  showDeleteConfirm: boolean;
  setShowDeleteConfirm: (show: boolean) => void;
  isDeletingEvent: boolean;
  goalIdToDelete: string | null;
  setEditGoalTime: (time: string) => void;
  setEditGoalScorerId: (scorerId: string) => void;
  setEditGoalAssisterId: (assisterId: string | undefined) => void;
}

const formatTime = (timeInSeconds: number): string => {
  // Whole seconds (review 4.15): a goal logged while paused has a fractional time
  // (610.09 s), which prefilled "10:10.090000000000032" and Save rejected it as an
  // invalid MM:SS until the coach retyped it.
  const total = Math.max(0, Math.floor(timeInSeconds));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
};

export function useGoalEditor(params: UseGoalEditorParams): UseGoalEditorResult {
  const {
    gameEvents,
    onUpdateGameEvent,
    onDeleteGameEvent,
    setLocalGameEvents,
    setIsEditingNotes,
    t,
    showToast,
  } = params;

  const [editingGoalId, setEditingGoalId] = useState<string | null>(null);
  const [editGoalTime, setEditGoalTime] = useState<string>('');
  const [editGoalScorerId, setEditGoalScorerId] = useState<string>('');
  const [editGoalAssisterId, setEditGoalAssisterId] = useState<string | undefined>(undefined);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [goalIdToDelete, setGoalIdToDelete] = useState<string | null>(null);
  // CR-H6: disables the confirm button while a delete is in flight (UX guard; the
  // hard guard against double-deletes lives in handleDeleteGameEvent).
  const [isDeletingEvent, setIsDeletingEvent] = useState(false);
  const goalTimeInputRef = useRef<HTMLInputElement>(null);

  const handleStartEditGoal = (goal: GameEvent) => {
    setEditingGoalId(goal.id);
    // An untimed goal has no time field; nothing to prefill.
    setEditGoalTime(isUntimedEvent(goal) ? '' : formatTime(goal.time));
    setEditGoalScorerId(goal.scorerId ?? '');
    setEditGoalAssisterId(goal.assisterId ?? '');
    setIsEditingNotes(false);
  };

  const handleCancelEditGoal = () => {
    setEditingGoalId(null);
  };

  const handleSaveEditGoal = () => {
    if (!editingGoalId) return;

    const originalGoal = gameEvents.find(e => e.id === editingGoalId);
    if (!originalGoal) {
      handleCancelEditGoal();
      return;
    }

    // Parse time MM:SS format. An untimed goal keeps its time (0) and its flag.
    const timeParts = editGoalTime.match(/^(\d{1,2}):(\d{1,2})$/);
    let timeInSeconds = 0;

    if (isUntimedEvent(originalGoal)) {
      timeInSeconds = originalGoal.time;
    } else if (timeParts) {
      const m = parseInt(timeParts[1], 10);
      const s = parseInt(timeParts[2], 10);
      if (!isNaN(m) && !isNaN(s) && m >= 0 && m <= 120 && s >= 0 && s < 60) {
        timeInSeconds = m * 60 + s;
      } else {
        showToast(t('gameStatsModal.invalidTimeFormat', 'Invalid time format. MM:SS'), 'error');
        goalTimeInputRef.current?.focus();
        return;
      }
    } else {
      showToast(t('gameStatsModal.invalidTimeFormat', 'Invalid time format. MM:SS'), 'error');
      goalTimeInputRef.current?.focus();
      return;
    }

    const updatedScorerId = editGoalScorerId;
    const updatedAssisterId = editGoalAssisterId || undefined;

    if (!updatedScorerId) {
      showToast(t('gameStatsModal.scorerRequired', 'Scorer must be selected.'), 'error');
      return;
    }

    const updatedEvent: GameEvent = {
      ...originalGoal,
      time: timeInSeconds,
      scorerId: updatedScorerId,
      assisterId: updatedAssisterId
    };

    if (onUpdateGameEvent) {
      onUpdateGameEvent(updatedEvent);
    }

    handleCancelEditGoal();
  };

  const handleGoalEditKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Enter') {
      handleSaveEditGoal();
    } else if (event.key === 'Escape') {
      handleCancelEditGoal();
    }
  };

  const triggerDeleteEvent = (goalId: string) => {
    setGoalIdToDelete(goalId);
    setShowDeleteConfirm(true);
  };

  const confirmDeleteEvent = async () => {
    if (isDeletingEvent) return; // ignore a double-tapped confirm
    setIsDeletingEvent(true);
    try {
      if (goalIdToDelete && onDeleteGameEvent) {
        const result = await onDeleteGameEvent(goalIdToDelete);
        // Only remove from local display state if persistence succeeded (or returned void)
        if (result !== false) {
          setLocalGameEvents(prevEvents => prevEvents.filter(event => event.id !== goalIdToDelete));
        }
      }
    } catch (error) {
      logger.error('[useGoalEditor] Failed to delete event:', error);
      showToast(t('gameStatsModal.deleteEventFailed', 'Failed to delete the event. Please try again.'), 'error');
    } finally {
      setIsDeletingEvent(false);
      setShowDeleteConfirm(false);
      setGoalIdToDelete(null);
    }
  };

  return {
    editingGoalId,
    editGoalTime,
    editGoalScorerId,
    editGoalAssisterId,
    goalTimeInputRef,
    handleStartEditGoal,
    handleCancelEditGoal,
    handleSaveEditGoal,
    handleGoalEditKeyDown,
    triggerDeleteEvent,
    confirmDeleteEvent,
    showDeleteConfirm,
    setShowDeleteConfirm,
    isDeletingEvent,
    goalIdToDelete,
    setEditGoalTime,
    setEditGoalScorerId,
    setEditGoalAssisterId,
  };
}
