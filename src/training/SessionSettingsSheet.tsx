'use client';

import React, { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { HiXMark } from 'react-icons/hi2';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import {
  MODAL_BACKDROP_BLOCKING,
  ModalSwitch,
  Z_LAYER,
  chipSelectedStyle,
  chipStyle,
  dialogTitleStyle,
  inputBaseStyle,
  labelStyle,
  primaryButtonStyle,
  wizardCloseButtonStyle,
} from '@/styles/modalStyles';
import type { GameType } from '@/types/game';
import { Stepper } from './SessionBlocks';
import SportChoice from './SportChoice';
import { TRAINING_GROUPS_ENABLED } from './feature';
import { TRAINING_LIMITS, type TrainingSession } from './types';

/** The house choice chip; chips sit in ONE row that scrolls sideways (E1). */
const chip = (on: boolean) => `${on ? chipSelectedStyle : chipStyle} min-h-10 flex-shrink-0 whitespace-nowrap`;
const CHIP_ROW = 'no-scrollbar scroll-fade-x -mx-4 flex gap-2 overflow-x-auto px-4 pb-1';
export const sameText = (a?: string, b?: string) => !!a && !!b && a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();

export interface SessionSettingsSheetProps {
  draft: TrainingSession;
  /** Changes one field of the practice (the editor's draft; nothing is saved here). */
  set: <K extends keyof TrainingSession>(key: K, value: TrainingSession[K]) => void;
  setExpected: (n: number) => void;
  /** The length the summary shows: the stored length, else the drills' total. */
  length: number;
  teams: readonly { id: string; name?: string }[];
  /**
   * The practice's sport ("Laji", owner r18; r19: shown to every coach). The default for its new
   * drills, the picker's filter and the AI; never its pictures.
   */
  sport: GameType;
  onSport: (sport: GameType) => void;
  placeOptions: readonly string[];
  venues: readonly { name: string }[];
  /** "+ Uusi" place: the text field is open. */
  newPlace: boolean;
  setNewPlace: (open: boolean) => void;
  repeat: boolean;
  onToggleRepeat: () => void;
  /**
   * r38 A25: the practice sits on a weekly slot ("pe 17:30–18:45"): a line saying so instead of the
   * switch (it showed OFF for a practice made from a slot, and turning it on read as a second slot).
   */
  onSlot?: string | null;
  onClose: () => void;
}

/**
 * The practice's when / where (r5, owner 2026-12-11): opened by the pencil of
 * the session editor's summary card. Date, time, length, team, place and
 * "Treeniaika toistuu viikoittain" (OFF by default for a new practice). Every change goes
 * straight into the editor's draft; "Valmis", Escape, the phone's back and a
 * tap outside close the sheet. Saving stays with the editor.
 */
export default function SessionSettingsSheet({
  draft,
  set,
  setExpected,
  length,
  teams,
  sport,
  onSport,
  placeOptions,
  venues,
  newPlace,
  setNewPlace,
  repeat,
  onToggleRepeat,
  onSlot = null,
  onClose,
}: SessionSettingsSheetProps) {
  const { t } = useTranslation();
  const titleId = useId();
  useEscapeToClose(true, onClose);
  useModalHardwareBack(true, () => {
    onClose();
    return false;
  });
  return (
    <div
      className={`${MODAL_BACKDROP_BLOCKING} ${Z_LAYER.takeover} items-end! font-ui text-ink sm:items-center!`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      data-testid="session-settings"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="s1-sheet flex max-h-[92dvh] w-full max-w-[480px] flex-col gap-4 overflow-y-auto rounded-t-[24px] p-4 sm:rounded-[24px]"
        style={{ paddingBottom: 'max(16px, env(safe-area-inset-bottom))' }}
      >
        <div className="flex items-center gap-3">
          <h2 id={titleId} className={`${dialogTitleStyle} min-w-0 flex-1`}>
            {t('training.session.settingsTitle', 'Time and place')}
          </h2>
          <button type="button" onClick={onClose} aria-label={t('common.close', 'Close')} className={wizardCloseButtonStyle}>
            <HiXMark className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Date + time: side by side when the sheet has room; stacked on a narrower phone so the date shows
            whole (E6). Final review S12: the room is measured in rem (a container query), so with large
            text they stack too ("18." / "17.12.20:" were cut). */}
        <div className="@container">
        <div className="grid grid-cols-1 gap-3 @min-[18rem]:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <div className="flex min-w-0 flex-col">
            <label htmlFor="session-date" className={labelStyle}>
              {t('training.session.date', 'Date')}
            </label>
            <input
              id="session-date"
              type="date"
              required
              value={draft.date}
              onChange={(e) => e.target.value && set('date', e.target.value)}
              className={`${inputBaseStyle} [color-scheme:dark]`}
              data-testid="session-date"
            />
          </div>
          <div className="flex min-w-0 flex-col">
            <label htmlFor="session-time" className={labelStyle}>
              {t('training.session.time', 'Time')}
            </label>
            <input
              id="session-time"
              type="time"
              value={draft.startTime}
              onChange={(e) => set('startTime', e.target.value)}
              className={`${inputBaseStyle} [color-scheme:dark]`}
              data-testid="session-time"
            />
          </div>
        </div>
        </div>

        <div className="flex items-center gap-3">
          <span id="session-planned-label" className={`${labelStyle} mb-0! min-w-0 flex-1`}>
            {t('training.session.planned', 'Session length')}
          </span>
          <Stepper value={length} onChange={(n) => set('durationMinutes', n)} label={t('training.session.planned', 'Session length')} testId="session-planned" />
        </div>

        {/* Expected count (#3): how many are coming, for the group sizes (only with Ryhmissä, #20). */}
        {TRAINING_GROUPS_ENABLED && (
          <div className="flex items-center gap-3" data-testid="session-expected">
            <div className="min-w-0 flex-1">
              <span className={labelStyle}>{t('training.session.expected', 'Expected players')}</span>
              <p className="text-[13px] leading-snug text-ink-3">{t('training.session.expectedHint', 'Roughly how many are coming. Sizes the groups.')}</p>
            </div>
            <Stepper
              value={draft.expectedCount ?? 0}
              onChange={setExpected}
              label={t('training.session.expected', 'Expected players')}
              step={1}
              max={TRAINING_LIMITS.EXPECTED_MAX}
              testId="session-expected-count"
            />
          </div>
        )}

        {/* Team: the whole age group by default (#2); a team only names who the practice is for. */}
        {teams.length > 1 && (
          <div className="flex flex-col">
            <span id="session-team-label" className={labelStyle}>
              {t('training.session.team', 'Team')}
            </span>
            <div role="group" aria-labelledby="session-team-label" className={CHIP_ROW} data-testid="session-team">
              <button type="button" className={chip(!draft.teamId)} aria-pressed={!draft.teamId} onClick={() => set('teamId', undefined)}>
                {t('training.session.wholeAgeGroup', 'Whole age group')}
              </button>
              {teams.map((team) => (
                <button
                  key={team.id}
                  type="button"
                  className={chip(draft.teamId === team.id)}
                  aria-pressed={draft.teamId === team.id}
                  onClick={() => set('teamId', team.id)}
                  data-testid="session-team-chip"
                >
                  {team.name || '?'}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* "Laji" (owner r18; r19: every coach): the practice's sport, even with one team. */}
        <div className="flex flex-col" data-testid="session-sport-row">
          <span id="session-sport-label" className={labelStyle}>
            {t('training.sport.label', 'Sport')}
          </span>
          <SportChoice t={t} value={sport} onPick={onSport} labelledBy="session-sport-label" testId="session-sport" />
        </div>

        {/* Place: chips (earlier sessions + the venue book) and "+ New" */}
        <div className="flex flex-col">
          <span id="session-place-label" className={labelStyle}>
            {t('training.session.place', 'Place')}
          </span>
          <div role="group" aria-labelledby="session-place-label" className={CHIP_ROW} data-testid="session-place-chips">
            {placeOptions.map((p) => {
              const on = !newPlace && sameText(p, draft.location);
              return (
                <button
                  key={p}
                  type="button"
                  className={chip(on)}
                  aria-pressed={on}
                  onClick={() => {
                    setNewPlace(false);
                    set('location', on ? '' : p);
                  }}
                  data-testid="session-place-chip"
                >
                  {p}
                </button>
              );
            })}
            <button
              type="button"
              className={chip(newPlace)}
              aria-pressed={newPlace}
              aria-expanded={newPlace}
              onClick={() => {
                if (!newPlace) {
                  set('location', '');
                  requestAnimationFrame(() => document.getElementById('session-place')?.focus());
                }
                setNewPlace(!newPlace);
              }}
              data-testid="session-place-new"
            >
              {t('training.session.placeNew', '+ New')}
            </button>
          </div>
          {newPlace && (
            <>
              <input
                id="session-place"
                type="text"
                list="session-place-venues"
                value={draft.location ?? ''}
                maxLength={TRAINING_LIMITS.SHORT_TEXT_MAX}
                onChange={(e) => set('location', e.target.value)}
                placeholder={t('training.session.placePlaceholder', 'e.g. the club pitch')}
                aria-label={t('training.session.placeNewLabel', 'New place')}
                className={`${inputBaseStyle} mt-2`}
                data-testid="session-place"
              />
              <datalist id="session-place-venues">
                {venues.map((v) => (
                  <option key={v.name} value={v.name} />
                ))}
              </datalist>
            </>
          )}
        </div>

        {/* "Treeniaika toistuu viikoittain" (#26): this practice's weekday, time, length and place as a slot. */}
        {onSlot ? (
          <div className="flex flex-col gap-0.5 rounded-[14px] border border-white/10 bg-surface/80 px-4 py-3" data-testid="session-on-slot">
            <span className="text-[16px] font-semibold text-ink">{t('training.slots.onSlot', 'Weekly practice slot: {{slot}}', { slot: onSlot })}</span>
            <span className="text-[13px] leading-snug text-ink-3">{t('training.slots.onSlotHint', 'Change or remove it in the training settings.')}</span>
          </div>
        ) : (
        <div className="-my-2">
          <ModalSwitch
            checked={repeat}
            onToggle={onToggleRepeat}
            disabled={!draft.startTime}
            hint={
              draft.startTime
                ? t('training.slots.repeatHint', 'The calendar shows upcoming practice days that have nothing planned yet.')
                : t('training.slots.repeatNeedsTime', 'Choose the time first.')
            }
            dataTestId="session-repeat"
          >
            {t('training.slots.repeat', 'Practice time repeats weekly')}
          </ModalSwitch>
        </div>
        )}

        <button type="button" onClick={onClose} className={`${primaryButtonStyle} min-h-12 w-full`} data-testid="session-settings-done">
          {t('training.session.settingsDone', 'Done')}
        </button>
      </div>
    </div>
  );
}
