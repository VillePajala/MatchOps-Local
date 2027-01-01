'use client';

import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiOutlineTrash, HiPlus } from 'react-icons/hi2';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useHardwareBackSubLevel, useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import ConfirmationModal from '@/components/ConfirmationModal';
import { useToast } from '@/contexts/ToastProvider';
import { newTrainingId } from './drillLibraryLogic';
import {
  ModalStickyPrimary,
  ModalSwitch,
  Z_LAYER,
  cardStyle,
  chipSelectedStyle,
  chipStyle,
  iconButtonDangerStyle,
  inlineFieldStyle,
  listRowStyle,
  groupedListStyle,
  sectionLabelStyle,
  secondaryButtonStyle,
  subtextStyle,
} from '@/styles/modalStyles';
import TrainingModal from './TrainingModal';
import { useTrainingRoster, useTrainingSettings } from './useTrainingSettings';
import { TRAINING_LIMITS, type TrainingLevel } from './types';
import { TRAINING_GROUPS_ENABLED } from './feature';
import PracticeSlotsSection from './PracticeSlotsSection';

/**
 * The training settings (plan section 13 #3 / #13), from the Treenit tab:
 * - Name-by-name attendance on / off (off by default: attendance is kept in
 *   MyClub; with it off the Practice Card has no attendance step and the groups
 *   are made from everyone). Attendance already marked is kept either way.
 * - Player levels: the coach names the levels ("Kilpa", "Harraste") and gives
 *   each player one. Training-local and coach-internal: stored with the
 *   training settings, never on the player, and hidden from shared output.
 *   Only with TRAINING_GROUPS_ENABLED (levels serve the groups, hidden for now,
 *   #20); stored levels are kept and saved back unchanged.
 * - Practice slots ("Harjoitusvuorot", #26, PracticeSlotsSection): the weekly
 *   slots, their period and the days off; `initialSection="slots"` opens the
 *   sheet there (the calendar's tip).
 * Saved as one settings record (user_settings.training_settings, migration 079).
 * The attendance switch saves at once (design review 2026-12-06, X6: one
 * setting needs no Save); the levels, while they exist, keep their Save.
 */
export default function TrainingSettingsSheet({ onClose, initialSection }: { onClose: () => void; initialSection?: 'slots' }) {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const settings = useTrainingSettings();
  const roster = useTrainingRoster();
  const [attendanceEnabled, setAttendanceEnabled] = useState(settings.attendanceEnabled);
  const [levels, setLevels] = useState<TrainingLevel[]>(settings.levels);
  const [playerLevels, setPlayerLevels] = useState<Record<string, string>>(settings.playerLevels);
  const [newLevel, setNewLevel] = useState('');
  const [saving, setSaving] = useState(false);
  const [slotsDirty, setSlotsDirty] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  // Unsaved work (owner 2026-12-11): a changed slot form or a typed day off, and -
  // while levels exist - unsaved level edits. The switch and the slots save at once.
  const dirty =
    slotsDirty ||
    (TRAINING_GROUPS_ENABLED &&
      (!!newLevel.trim() ||
        JSON.stringify(levels) !== JSON.stringify(settings.levels) ||
        JSON.stringify(playerLevels) !== JSON.stringify(settings.playerLevels)));
  /** X / Escape: with unsaved work, "Hylätäänkö muutokset?" first; clean = just close. */
  const requestClose = () => {
    if (dirty) setConfirmDiscard(true);
    else onClose();
  };
  useEscapeToClose(!confirmDiscard, requestClose);
  // Device back: the sheet's own entry closes a clean sheet; with unsaved work a
  // pre-pushed step asks first (nothing is re-pushed after a back). The return
  // true is a safety net only, unreachable while that step holds its entry.
  useModalHardwareBack(true, () => {
    if (dirty) {
      setConfirmDiscard(true);
      return true;
    }
    onClose();
  });
  // Kept while saving too (back then does nothing), so a back never falls
  // through to the re-arm safety net above.
  useHardwareBackSubLevel(dirty && !confirmDiscard, () => {
    if (!saving) setConfirmDiscard(true);
  });

  const addLevel = () => {
    const name = newLevel.trim().slice(0, 40);
    if (!name || levels.length >= TRAINING_LIMITS.LEVELS_MAX) return;
    if (levels.some((l) => l.name.toLocaleLowerCase('fi') === name.toLocaleLowerCase('fi'))) return;
    setLevels([...levels, { id: newTrainingId('lvl'), name }]);
    setNewLevel('');
  };
  const removeLevel = (id: string) => {
    setLevels(levels.filter((l) => l.id !== id));
    setPlayerLevels(Object.fromEntries(Object.entries(playerLevels).filter(([, levelId]) => levelId !== id)));
  };
  const setPlayerLevel = (playerId: string, levelId: string | null) => {
    const next = { ...playerLevels };
    if (levelId) next[playerId] = levelId;
    else delete next[playerId];
    setPlayerLevels(next);
  };

  const toggleAttendance = async () => {
    const next = !attendanceEnabled;
    setAttendanceEnabled(next);
    setSaving(true);
    const ok = await settings.update({ attendanceEnabled: next });
    setSaving(false);
    if (!ok) {
      setAttendanceEnabled(!next);
      showToast(t('training.settings.saveFailed', 'Could not save the settings. Try again.'), 'error');
    }
  };

  const save = async () => {
    setSaving(true);
    const cleanLevels = levels.map((l) => ({ ...l, name: l.name.trim() })).filter((l) => l.name);
    const ids = new Set(cleanLevels.map((l) => l.id));
    const ok = await settings.update({
      levels: cleanLevels,
      playerLevels: Object.fromEntries(Object.entries(playerLevels).filter(([, id]) => ids.has(id))),
    });
    setSaving(false);
    if (!ok) {
      showToast(t('training.settings.saveFailed', 'Could not save the settings. Try again.'), 'error');
      return;
    }
    onClose();
  };

  return (
    <>
      <TrainingModal
        title={t('training.settings.title', 'Training settings')}
        onClose={requestClose}
        closeLabel={t('common.close', 'Close')}
        zClass={Z_LAYER.modal}
        testId="training-settings"
        footer={
          TRAINING_GROUPS_ENABLED ? (
            <ModalStickyPrimary onClick={() => void save()} disabled={saving} dataTestId="settings-save">
              {t('training.settings.save', 'Save')}
            </ModalStickyPrimary>
          ) : undefined
        }
      >
        {/* Attendance: one switch, saved at once. */}
        <div className={`${cardStyle} py-1!`}>
          <ModalSwitch
            checked={attendanceEnabled}
            onToggle={() => void toggleAttendance()}
            disabled={saving}
            hint={
              TRAINING_GROUPS_ENABLED
                ? t('training.settings.attendanceHint', 'Mark who is here in the open practice session. Off: the groups are made from everyone.')
                : t('training.settings.attendanceHintPlain', 'Mark who is here in the open practice session.')
            }
            dataTestId="settings-attendance"
          >
            {t('training.settings.attendance', 'Name-by-name attendance')}
          </ModalSwitch>
        </div>

        {/* Practice slots (#26): saved at once, like the attendance switch. */}
        <PracticeSlotsSection focus={initialSection === 'slots'} onDirtyChange={setSlotsDirty} />

        {/* Levels (only with Ryhmissä, #20) */}
        {TRAINING_GROUPS_ENABLED && (
          <section aria-labelledby="training-levels-title" className="flex flex-col gap-2">
            <h3 id="training-levels-title" className={`${sectionLabelStyle} px-1`}>
              {t('training.levels.title', 'Player levels')}
            </h3>
            <p className={`${subtextStyle} px-1`}>{t('training.levels.hint', 'Optional. Only you see them: they make level groups and level variants of a drill.')}</p>
            <ul className="flex flex-col gap-2">
              {levels.map((l, i) => (
                <li key={l.id} className="flex items-center gap-2" data-testid="settings-level">
                  <input
                    type="text"
                    value={l.name}
                    maxLength={40}
                    onChange={(e) => setLevels(levels.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                    aria-label={t('training.levels.nameLabel', 'Name of level {{n}}', { n: i + 1 })}
                    className={`${inlineFieldStyle} min-w-0 flex-1`}
                  />
                  <button
                    type="button"
                    onClick={() => removeLevel(l.id)}
                    aria-label={t('training.levels.remove', 'Remove level {{name}}', { name: l.name })}
                    className={iconButtonDangerStyle}
                  >
                    <HiOutlineTrash className="h-5 w-5" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
            {levels.length < TRAINING_LIMITS.LEVELS_MAX && (
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={newLevel}
                  maxLength={40}
                  onChange={(e) => setNewLevel(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addLevel();
                    }
                  }}
                  placeholder={t('training.levels.placeholder', 'e.g. Advanced')}
                  aria-label={t('training.levels.new', 'New level')}
                  className={`${inlineFieldStyle} min-w-0 flex-1`}
                  data-testid="settings-level-new"
                />
                <button
                  type="button"
                  onClick={addLevel}
                  disabled={!newLevel.trim()}
                  className={`${secondaryButtonStyle} min-h-11! flex-shrink-0 px-4! text-sm!`}
                  data-testid="settings-level-add"
                >
                  <HiPlus className="h-4 w-4" aria-hidden="true" />
                  {t('training.levels.add', 'Add')}
                </button>
              </div>
            )}
          </section>
        )}

        {/* Each player's level */}
        {TRAINING_GROUPS_ENABLED && levels.length > 0 && (
          <section aria-labelledby="training-player-levels-title" className="flex flex-col gap-2">
            <h3 id="training-player-levels-title" className={`${sectionLabelStyle} px-1`}>
              {t('training.levels.players', 'Players')}
            </h3>
            {roster.length === 0 ? (
              <p className={subtextStyle}>{t('training.card.noRoster', 'No players yet.')}</p>
            ) : (
              <ul className={groupedListStyle}>
                {roster.map((p) => (
                  <li key={p.id} className={`${listRowStyle} flex-wrap py-2`} data-testid="settings-player">
                    <span className="min-w-[96px] flex-1 truncate text-[16px] font-semibold text-ink">{p.nickname || p.name}</span>
                    <div role="group" aria-label={t('training.levels.playerLevel', 'Level of {{name}}', { name: p.nickname || p.name })} className="flex flex-wrap gap-1.5">
                      {levels.map((l) => {
                        const on = playerLevels[p.id] === l.id;
                        return (
                          <button
                            key={l.id}
                            type="button"
                            aria-pressed={on}
                            onClick={() => setPlayerLevel(p.id, on ? null : l.id)}
                            className={`${on ? chipSelectedStyle : chipStyle} min-h-11!`}
                            data-testid="settings-player-level"
                          >
                            {l.name || '?'}
                          </button>
                        );
                      })}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </TrainingModal>
      <ConfirmationModal
        isOpen={confirmDiscard}
        title={t('training.drills.discardTitle', 'Discard changes?')}
        message={t('training.settings.discardBody', 'Your changes to the training settings are not saved.')}
        confirmLabel={t('training.drills.discard', 'Discard')}
        cancelLabel={t('training.drills.keepEditing', 'Keep editing')}
        variant="danger"
        onConfirm={() => {
          setConfirmDiscard(false);
          onClose();
        }}
        onCancel={() => setConfirmDiscard(false)}
        hardwareBack
      />
    </>
  );
}
