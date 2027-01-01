'use client';

import { useHoldUnsavedInput } from '@/utils/unsavedInputSignal';
import React, { useState, useId, useRef } from 'react';
import { CollapsibleModalHeader, ModalStickyPrimary, modalStickyBarStyle, primaryButtonStyle, secondaryButtonStyle, modalContainerStyle, cardStyle, labelStyle, inputBaseStyle, textareaStyle, inputErrorStyle, fieldErrorStyle, fieldHintStyle, switchInputStyle } from '@/styles/modalStyles';
import { useHardwareBackSubLevel } from '@/hooks/useModalHardwareBack';
import { useTranslation } from 'react-i18next';
import { Player } from '@/types';
import { useSamePlayerQuestion } from './SamePlayerQuestion';
import logger from '@/utils/logger';
import { MODAL_BACKDROP, Z_LAYER } from '@/styles/modalStyles';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { joinTypedNames, splitTypedNames } from '@/utils/splitPastedNames';
import { VALIDATION_LIMITS } from '@/config/validationLimits';

interface PlayerDetailsModalProps {
  isOpen: boolean;
  onClose: () => void;
  mode: 'create' | 'edit';
  player?: Player | null;
  players: Player[]; // Available players list (for future enhancements)
  /** Resolves `false` when the player was not added (the form then stays open). */
  onAddPlayer?: (playerData: { name: string; nickname: string; jerseyNumber: string; notes: string }) => void | boolean | Promise<void | boolean>;
  onUpdatePlayer?: (playerId: string, updates: Partial<Omit<Player, 'id'>>) => Promise<void>;
  isRosterUpdating?: boolean;
}

const PlayerDetailsModal: React.FC<PlayerDetailsModalProps> = ({
  isOpen,
  onClose,
  mode,
  player,
  players, // Reserved for future use
  onAddPlayer,
  onUpdatePlayer,
  isRosterUpdating,
}) => {
  const { t } = useTranslation();
  // An open player form must survive a long switch to another app (review 7.1).
  useHoldUnsavedInput(isOpen);

  // Form state
  const { askSamePlayer, samePlayerDialog } = useSamePlayerQuestion(players);
  // The question over this form owns Escape while it is open.
  useEscapeToClose(isOpen, onClose, !samePlayerDialog);
  const modalTitleId = useId();
  const [name, setName] = useState('');
  const [nickname, setNickname] = useState('');
  const [jerseyNumber, setJerseyNumber] = useState('');
  const [notes, setNotes] = useState('');
  // Edit only (review R4): the coach's regular keeper, as the roster has always stored it.
  const [isGoalie, setIsGoalie] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  // Review 7.10: a duplicate number or a failed save used to close the form and
  // drop what was typed; the only message was off-screen under the roster list.
  const [numberError, setNumberError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  // Review 7.11: a double tap on Lisää must not save twice. A ref stops the second
  // tap at once (state commits too late); the state disables the button meanwhile.
  const savingRef = useRef(false);
  const [isSaving, setIsSaving] = useState(false);
  // "Add next": the name of the player just added while the form stays open,
  // so the coach sees the save landed before typing the next one.
  const [lastAddedName, setLastAddedName] = useState<string | null>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);

  // Initialize form when player changes or modal opens
  React.useLayoutEffect(() => {
    if (isOpen) {
      setNameError(null);
      setNumberError(null);
      setSaveError(null);
      setLastAddedName(null);
      if (mode === 'create') {
        // Reset form for create mode
        setName('');
        setNickname('');
        setJerseyNumber('');
        setNotes('');
        setIsGoalie(false);
      } else if (player) {
        // Load existing player data for edit mode
        setName(player.name || '');
        setNickname(player.nickname || '');
        setJerseyNumber(player.jerseyNumber || '');
        setNotes(player.notes || '');
        setIsGoalie(!!player.isGoalie);
      }
    }
  }, [mode, player, isOpen]);

  /** `addNext` (create only): save, then clear the form for the next player instead of closing. */
  const handleSave = async (addNext = false) => {
    if (savingRef.current) return;
    savingRef.current = true;
    setIsSaving(true);
    try {
      await saveOnce(addNext);
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };

  /**
   * "Aino, Eeli, Hilla" in the name field: several players, by name only. The
   * ones that could not be added stay in the field with the reason.
   */
  const addSeveral = async (names: string[], addNext: boolean) => {
    if (!onAddPlayer) return;
    setSaveError(null);
    const taken = new Set(players.map((p) => p.name.trim().toLowerCase()));
    const added: string[] = [];
    const duplicates: string[] = [];
    const failed: string[] = [];
    let calledOff: string[] = [];
    let archivedName: string | null = null;
    for (const [index, one] of names.entries()) {
      const key = one.toLowerCase();
      if (taken.has(key)) {
        duplicates.push(one);
        continue;
      }
      const same = await askSamePlayer(one);
      if (same === 'dismissed') {
        calledOff = names.slice(index);
        break;
      }
      if (same !== 'different') {
        if (same.archived) archivedName = same.name;
        continue; // already in the list: nobody to add
      }
      try {
        if ((await onAddPlayer({ name: one, nickname: '', jerseyNumber: '', notes: '' })) === false) {
          failed.push(one);
          continue;
        }
      } catch (error) {
        logger.error('Failed to add a player:', error);
        failed.push(one);
        continue;
      }
      taken.add(key);
      added.push(one);
    }
    const left = [...duplicates, ...failed, ...calledOff];
    if (left.length === 0 && !addNext && !archivedName) {
      onClose();
      return;
    }
    setName(joinTypedNames(left));
    setNameError(
      duplicates.length > 0
        ? t('playerDetailsModal.duplicateNameError', 'A player with this name already exists')
        : archivedName && archivedMessage(archivedName),
    );
    if (failed.length > 0) {
      setSaveError(t('rosterSettingsModal.errors.addFailed', 'Error adding player {{playerName}}. Please try again.', { playerName: failed.join(', ') }));
    }
    setLastAddedName(added.length > 0 ? added.join(', ') : null);
    nameInputRef.current?.focus();
  };

  const archivedMessage = (playerName: string) =>
    t('gameSettingsModal.playerIsArchived', '{{name}} is archived - restore them in the player list first.', { name: playerName });

  const clearForNext = (addedName: string | null) => {
    // Keep the form open, empty, with the cursor back in the name field.
    setName('');
    setNickname('');
    setJerseyNumber('');
    setNotes('');
    setNameError(null);
    setNumberError(null);
    setLastAddedName(addedName);
    nameInputRef.current?.focus();
  };

  const saveOnce = async (addNext: boolean) => {
    const names =
      mode === 'create' ? splitTypedNames(name, { maxNameLength: VALIDATION_LIMITS.PLAYER_NAME_MAX }) : [name.trim()];
    const trimmedNickname = nickname.trim();

    // A nickname, number or note belongs to one player, so then it is one.
    if (names.length > 1 && !trimmedNickname && !jerseyNumber.trim() && !notes.trim()) {
      await addSeveral(names, addNext);
      return;
    }
    // One name goes without the separators around it ("Aino;").
    const trimmedName = names.length > 1 ? name.trim() : names[0];
    if (!trimmedName) {
      return; // Name is required
    }

    // Check for duplicate name
    const isDuplicate = players.some(p =>
      p.name.toLowerCase() === trimmedName.toLowerCase() &&
      (mode === 'create' || p.id !== player?.id)  // Exclude self in edit mode
    );

    if (isDuplicate) {
      setNameError(t('playerDetailsModal.duplicateNameError', 'A player with this name already exists'));
      return;  // Don't close modal
    }

    // Same rule the roster applies, checked here so the coach sees it at the field.
    const trimmedNumber = jerseyNumber.trim();
    if (mode === 'create' && trimmedNumber) {
      const numberTaken = players.some(p => p.jerseyNumber && p.jerseyNumber.trim() === trimmedNumber);
      if (numberTaken) {
        setNumberError(t('rosterSettingsModal.errors.duplicateNumber', 'A player with this jersey number already exists. Please use a different number or leave it blank.'));
        return;  // Don't close modal
      }
    }
    setSaveError(null);

    try {
      if (mode === 'create') {
        // Create new player
        if (!onAddPlayer) return;

        const same = await askSamePlayer(trimmedName);
        if (same === 'dismissed') return;
        if (same !== 'different') {
          // Already in the list: nobody is added.
          if (same.archived) setNameError(archivedMessage(same.name));
          else if (addNext) clearForNext(null);
          else onClose();
          return;
        }

        const added = await onAddPlayer({
          name: trimmedName,
          nickname: trimmedNickname,
          jerseyNumber: trimmedNumber,
          notes: notes.trim(),
        });
        if (added === false) {
          // Not added: keep the form and what was typed.
          setSaveError(t('rosterSettingsModal.errors.addFailed', 'Error adding player {{playerName}}. Please try again.', { playerName: trimmedName }));
          return;
        }
        if (addNext) {
          clearForNext(trimmedName);
          return;
        }
      } else {
        // Update existing player
        if (!player || !onUpdatePlayer) return;

        const updates: Partial<Omit<Player, 'id'>> = {};

        if (trimmedName !== player.name) updates.name = trimmedName;
        if (trimmedNickname !== (player.nickname || '')) updates.nickname = trimmedNickname;
        if (jerseyNumber !== (player.jerseyNumber || '')) updates.jerseyNumber = jerseyNumber;
        if (notes !== (player.notes || '')) updates.notes = notes;
        if (isGoalie !== !!player.isGoalie) updates.isGoalie = isGoalie;

        if (Object.keys(updates).length > 0) {
          await onUpdatePlayer(player.id, updates);
        }
      }

      onClose();
    } catch (error) {
      logger.error('Failed to save player:', error);
      // Error displayed to user via parent component toast
    }
  };

  const handleCancel = () => {
    onClose();
  };

  // Cancel THIS nested dialog on hardware back instead of falling through to the
  // parent roster manager. A PREEMPTIVE sub-guard so back#1 cancels the dialog
  // and back#2 still reaches the manager's sentinel - no fragile
  // re-arm-after-a-back (which fails on Android WebViews and would exit the app).
  useHardwareBackSubLevel(isOpen, handleCancel);

  if (!isOpen) {
    return null;
  }

  const isPending = isRosterUpdating || isSaving;

  return (
    <div className={`${MODAL_BACKDROP} ${Z_LAYER.modalNested}`} role="dialog" aria-modal="true" aria-labelledby={modalTitleId}>
      <div className={`${modalContainerStyle} h-full w-full relative`}>

        {/* Chrome slimming: X-header (Cancel) + sticky Save. */}
        <CollapsibleModalHeader
          titleId={modalTitleId}
          title={mode === 'create'
            ? t('playerDetailsModal.createTitle', 'Add Player')
            : t('playerDetailsModal.editTitle', 'Player Details')}
          onClose={handleCancel}
          closeLabel={t('common.cancel', 'Cancel')}
        />

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto min-h-0 px-4 pt-3 pb-6">
          <div className={cardStyle}>
            <div className="space-y-5">
              {/* Name */}
              <div>
                <label className={labelStyle}>
                  {t('playerDetailsModal.nameLabel', 'Player Name')} *
                </label>
                <input
                  ref={nameInputRef}
                  type="text"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setNameError(null);
                    setLastAddedName(null);
                  }}
                  placeholder={t('playerDetailsModal.namePlaceholder', 'Enter player name')}
                  className={`${inputBaseStyle} ${nameError ? inputErrorStyle : ''}`}
                  required
                />
                <p className={fieldHintStyle}>
                  {t('privacyHints.firstNameEnough', 'A first name or nickname is enough.')}
                </p>
                {nameError && (
                  <p className={fieldErrorStyle}>{nameError}</p>
                )}
                {saveError && (
                  <p className={fieldErrorStyle} role="alert" data-testid="player-save-error">{saveError}</p>
                )}
                {lastAddedName && (
                  <p className="mt-1.5 font-ui text-sm text-win" role="status" data-testid="player-added-status">
                    {t('playerDetailsModal.addedStatus', 'Added: {{name}}', { name: lastAddedName })}
                  </p>
                )}
              </div>

              {/* Nickname */}
              <div>
                <label className={labelStyle}>
                  {t('playerDetailsModal.nicknameLabel', 'Nickname')}
                </label>
                <input
                  type="text"
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  placeholder={t('playerDetailsModal.nicknamePlaceholder', 'Optional nickname')}
                  className={inputBaseStyle}
                />
                <p className={fieldHintStyle}>
                  {t('playerDetailsModal.nicknameHint', 'Shown on field if provided')}
                </p>
              </div>

              {/* Jersey Number */}
              <div>
                <label className={labelStyle}>
                  {t('playerDetailsModal.jerseyNumberLabel', 'Jersey Number')}
                </label>
                <input
                  type="text"
                  value={jerseyNumber}
                  onChange={(e) => {
                    setJerseyNumber(e.target.value);
                    setNumberError(null);
                  }}
                  placeholder={t('playerDetailsModal.jerseyNumberPlaceholder', 'e.g., 10')}
                  className={inputBaseStyle}
                />
              </div>

              {numberError && (
                <p className={`${fieldErrorStyle} -mt-3.5`} role="alert" data-testid="player-number-error">{numberError}</p>
              )}

              {/* Keeper (edit only, review R4) */}
              {mode === 'edit' && (
                <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3">
                  <span className={`${labelStyle} mb-0!`}>{t('playerDetailsModal.goalieLabel', 'Goalkeeper')}</span>
                  <input
                    type="checkbox"
                    role="switch"
                    aria-checked={isGoalie}
                    checked={isGoalie}
                    onChange={(e) => setIsGoalie(e.target.checked)}
                    data-testid="player-goalie-toggle"
                    className={switchInputStyle}
                  />
                </label>
              )}

              {/* Notes */}
              <div>
                <label className={labelStyle}>
                  {t('playerDetailsModal.notesLabel', 'Notes')}
                </label>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={t('playerDetailsModal.notesPlaceholder', 'Optional notes about this player')}
                  rows={3}
                  className={textareaStyle}
                />
                <p className={fieldHintStyle}>
                  {t('privacyHints.noHealthData', 'Do not record health information.')}
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        {mode === 'create' ? (
          // Create: "Add next" saves and keeps the form open for the next
          // player (building a roster one by one); "Add" saves and closes.
          <div className={`${modalStickyBarStyle} flex gap-3`}>
            <button
              type="button"
              onClick={() => void handleSave(true)}
              disabled={!name.trim() || isPending}
              data-testid="player-add-next"
              className={`${secondaryButtonStyle} flex-1 min-h-12`}
            >
              {t('playerDetailsModal.addNext', 'Add next')}
            </button>
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={!name.trim() || isPending}
              data-testid="tour-save-player"
              className={`${primaryButtonStyle} flex-1 min-h-12`}
            >
              {isPending ? t('common.saving', 'Saving...') : t('common.add', 'Add')}
            </button>
          </div>
        ) : (
          <ModalStickyPrimary onClick={() => void handleSave()} disabled={!name.trim() || isPending} dataTestId="tour-save-player">
            {isPending ? t('common.saving', 'Saving...') : t('common.save', 'Save')}
          </ModalStickyPrimary>
        )}
      </div>
      {samePlayerDialog}
    </div>
  );
};

export default PlayerDetailsModal;
