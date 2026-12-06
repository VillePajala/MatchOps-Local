'use client';

import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiOutlineTrash, HiPlus, HiXMark } from 'react-icons/hi2';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { useToast } from '@/contexts/ToastProvider';
import { newTrainingId } from './drillLibrary';
import { FIELD, LABEL } from './SessionBlocks';
import { useTrainingRoster, useTrainingSettings } from './useTrainingSettings';
import { TRAINING_LIMITS, type TrainingLevel } from './types';
import { TRAINING_GROUPS_ENABLED } from './feature';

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
 * Saved as one settings record (user_settings.training_settings, migration 079).
 */
export default function TrainingSettingsSheet({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const settings = useTrainingSettings();
  const roster = useTrainingRoster();
  const [attendanceEnabled, setAttendanceEnabled] = useState(settings.attendanceEnabled);
  const [levels, setLevels] = useState<TrainingLevel[]>(settings.levels);
  const [playerLevels, setPlayerLevels] = useState<Record<string, string>>(settings.playerLevels);
  const [newLevel, setNewLevel] = useState('');
  const [saving, setSaving] = useState(false);
  useEscapeToClose(true, onClose);
  useModalHardwareBack(true, () => {
    onClose();
    return false;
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

  const save = async () => {
    setSaving(true);
    const cleanLevels = levels.map((l) => ({ ...l, name: l.name.trim() })).filter((l) => l.name);
    const ids = new Set(cleanLevels.map((l) => l.id));
    const ok = await settings.update({
      attendanceEnabled,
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
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="training-settings-title"
      data-testid="training-settings"
      className="s1-canvas fixed inset-0 z-[60] overflow-y-auto font-ui text-ink antialiased"
      style={{ paddingTop: 'max(14px, env(safe-area-inset-top))', paddingBottom: 'max(24px, env(safe-area-inset-bottom))' }}
    >
      <div className="mx-auto flex w-full max-w-[640px] flex-col gap-5 px-4 pb-28 sm:px-7">
        <div className="flex items-center gap-3">
          <h2 id="training-settings-title" className="min-w-0 flex-1 font-display text-[clamp(26px,7vw,32px)] font-extrabold leading-none">
            {t('training.settings.title', 'Training settings')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.cancel', 'Cancel')}
            className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full border border-white/10 bg-surface-2 text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
          >
            <HiXMark className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Attendance */}
        <label className="s1-raised flex min-h-[64px] items-center gap-3 rounded-[18px] p-3">
          <span className="min-w-0 flex-1">
            <span className="block text-[16px] font-semibold text-ink">{t('training.settings.attendance', 'Name-by-name attendance')}</span>
            <span className="block text-[13px] leading-snug text-ink-3">
              {t('training.settings.attendanceHint', 'Mark who is here on the Practice Card. Off: the groups are made from everyone.')}
            </span>
          </span>
          <input
            type="checkbox"
            role="switch"
            checked={attendanceEnabled}
            onChange={(e) => setAttendanceEnabled(e.target.checked)}
            className="h-6 w-11 flex-shrink-0 accent-[var(--color-action,#38bdf8)]"
            data-testid="settings-attendance"
          />
        </label>

        {/* Levels (only with Ryhmissä, #20) */}
        {TRAINING_GROUPS_ENABLED && (
        <section aria-labelledby="training-levels-title" className="flex flex-col gap-2">
          <h3 id="training-levels-title" className={LABEL}>
            {t('training.levels.title', 'Player levels')}
          </h3>
          <p className="text-[13px] leading-snug text-ink-3">
            {t('training.levels.hint', 'Optional. Only you see them: they make level groups and level variants of a drill.')}
          </p>
          <ul className="flex flex-col gap-2">
            {levels.map((l, i) => (
              <li key={l.id} className="flex items-center gap-2" data-testid="settings-level">
                <input
                  type="text"
                  value={l.name}
                  maxLength={40}
                  onChange={(e) => setLevels(levels.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                  aria-label={t('training.levels.nameLabel', 'Level {{n}}', { n: i + 1 })}
                  className={`${FIELD} h-11 min-w-0 flex-1`}
                />
                <button
                  type="button"
                  onClick={() => removeLevel(l.id)}
                  aria-label={t('training.levels.remove', 'Remove level {{name}}', { name: l.name })}
                  className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-ink-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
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
                placeholder={t('training.levels.placeholder', 'e.g. Kilpa')}
                aria-label={t('training.levels.new', 'New level')}
                className={`${FIELD} h-11 min-w-0 flex-1`}
                data-testid="settings-level-new"
              />
              <button
                type="button"
                onClick={addLevel}
                disabled={!newLevel.trim()}
                className="s1-ghost flex h-11 flex-shrink-0 items-center gap-1.5 rounded-full px-4 text-[14px] font-semibold text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action disabled:opacity-35"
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
            <h3 id="training-player-levels-title" className={LABEL}>
              {t('training.levels.players', 'Players')}
            </h3>
            {roster.length === 0 ? (
              <p className="text-[14px] text-ink-3">{t('training.card.noRoster', 'No players yet.')}</p>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {roster.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center gap-2 rounded-[14px] bg-surface px-3 py-2" data-testid="settings-player">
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
                            className={`h-11 rounded-full px-3.5 text-[14px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action ${
                              on ? 's1-primary' : 'border border-white/10 bg-surface-2 text-ink-2'
                            }`}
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
      </div>

      <div
        className="fixed inset-x-0 bottom-0 z-[60] border-t border-white/[0.06] bg-[rgb(2_6_23/0.92)] backdrop-blur-sm"
        style={{ paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }}
      >
        <div className="mx-auto flex w-full max-w-[640px] items-center gap-3 px-4 pt-3 sm:px-7">
          <button
            type="button"
            onClick={onClose}
            className="s1-ghost h-12 flex-1 rounded-full px-5 text-[16px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
          >
            {t('common.cancel', 'Cancel')}
          </button>
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving}
            className="s1-primary h-12 flex-[2] rounded-full px-6 text-[16px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            data-testid="settings-save"
          >
            {t('training.settings.save', 'Save')}
          </button>
        </div>
      </div>
    </div>
  );
}
