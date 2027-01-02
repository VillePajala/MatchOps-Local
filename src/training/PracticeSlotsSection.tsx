'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiChevronDown, HiOutlineTrash, HiPlus } from 'react-icons/hi2';
import { useToast } from '@/contexts/ToastProvider';
import { useKnownVenues } from '@/hooks/useKnownVenues';
import { formatClock, appLocale, formatAppDateRange } from '@/utils/localeFormat';
import {
  cardStyle,
  chipSelectedStyle,
  chipStyle,
  fieldErrorStyle,
  groupedListStyle,
  iconButtonDangerStyle,
  inputBaseStyle,
  labelStyle,
  listRowStyle,
  primaryButtonStyle,
  secondaryButtonStyle,
  sectionLabelStyle,
  subtextStyle,
} from '@/styles/modalStyles';
import { addDays, noonOf } from './calendar';
import { newTrainingId } from './drillLibraryLogic';
import { sessionPlaceOptions } from './sessionBuilder';
import { useTrainingSessions } from './useTrainingSessions';
import { useTrainingSettings } from './useTrainingSettings';
import {
  TRAINING_LIMITS,
  normalizeDaysOff,
  normalizeSlotPeriod,
  normalizeSlots,
  type TrainingDayOff,
  type TrainingSlot,
  type TrainingSlotPeriod,
} from './types';

/** A Monday, to name the weekdays 1-7 in the app's language. */
const A_MONDAY = '2024-01-01';

/** "ti 17:00–18:15" in the app's language. */
export function slotText(slot: Pick<TrainingSlot, 'weekday' | 'start' | 'end'>, language?: string): string {
  const day = new Intl.DateTimeFormat(appLocale(language), { weekday: 'short' }).format(noonOf(addDays(A_MONDAY, slot.weekday - 1)));
  return `${day} ${formatClock(slot.start)}–${formatClock(slot.end)}`;
}

type Draft = { id: string | null; weekday: number; start: string; end: string; location: string };

/**
 * "Harjoitusvuorot" in the training settings (owner 2026-12-07, plan section
 * 13.10 #26): the weekly practice slots {weekday, start, end, place} (add /
 * edit / remove), the period they apply in (e.g. the season, both ends
 * optional) and the days off (single dates or ranges, e.g. holidays). Every
 * change saves at once into the training settings record (the same JSONB as
 * the attendance switch; no migration) and is put back with an error when the
 * save fails. The calendar shows the slot days with nothing planned; the
 * Home row reminds of them the day before and on the day.
 */
export default function PracticeSlotsSection({
  focus = false,
  onDirtyChange,
}: {
  focus?: boolean;
  /** Unsaved input here (a slot form changed, a day off typed but not added): the sheet asks before closing. */
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const language = i18n?.language;
  const { showToast } = useToast();
  const settings = useTrainingSettings();
  const { sessions } = useTrainingSessions();
  const venues = useKnownVenues(null);
  const places = useMemo(() => sessionPlaceOptions(sessions, venues.map((v) => v.name)).slice(0, 8), [sessions, venues]);

  const [slots, setSlots] = useState<TrainingSlot[]>(settings.schedule.slots);
  const [period, setPeriod] = useState<TrainingSlotPeriod>(settings.schedule.period ?? {});
  const [daysOff, setDaysOff] = useState<TrainingDayOff[]>(settings.schedule.daysOff);
  const [draft, setDraft] = useState<Draft | null>(() =>
    focus && settings.schedule.slots.length === 0 ? { id: null, weekday: 2, start: '17:00', end: '18:15', location: '' } : null,
  );
  // The slot form as it opened: only a change to it is unsaved work.
  const [draftBase, setDraftBase] = useState<Draft | null>(draft);
  const openDraft = (d: Draft) => {
    setDraft(d);
    setDraftBase(d);
  };
  const [offFrom, setOffFrom] = useState('');
  const [offTo, setOffTo] = useState('');
  const [saving, setSaving] = useState(false);
  /** Polish #12: which of the period / days-off rows is open (one at a time). */
  const [openPart, setOpenPart] = useState<'period' | 'daysOff' | null>(null);
  const sectionRef = useRef<HTMLElement>(null);

  const dirty = (!!draft && JSON.stringify(draft) !== JSON.stringify(draftBase)) || !!offFrom || !!offTo;
  const onDirtyRef = useRef(onDirtyChange);
  useEffect(() => {
    onDirtyRef.current = onDirtyChange;
  });
  useEffect(() => {
    onDirtyRef.current?.(dirty);
  }, [dirty]);

  // Opened from the calendar's tip: straight to the slots.
  useEffect(() => {
    if (focus) sectionRef.current?.scrollIntoView?.({ block: 'start' });
  }, [focus]);

  const weekdays = useMemo(() => {
    const fmt = new Intl.DateTimeFormat(appLocale(language), { weekday: 'short' });
    return Array.from({ length: 7 }, (_, i) => ({ weekday: i + 1, name: fmt.format(noonOf(addDays(A_MONDAY, i))) }));
  }, [language]);

  /** Save a change at once; put it back and say so when the save fails. */
  const persist = async (patch: { slots?: TrainingSlot[]; slotPeriod?: TrainingSlotPeriod; daysOff?: TrainingDayOff[] }, undo: () => void) => {
    setSaving(true);
    const ok = await settings.update({
      ...('slots' in patch ? { slots: patch.slots && patch.slots.length > 0 ? patch.slots : undefined } : {}),
      ...('slotPeriod' in patch ? { slotPeriod: patch.slotPeriod } : {}),
      ...('daysOff' in patch ? { daysOff: patch.daysOff && patch.daysOff.length > 0 ? patch.daysOff : undefined } : {}),
    });
    setSaving(false);
    if (!ok) {
      undo();
      showToast(t('training.settings.saveFailed', 'Could not save the settings. Try again.'), 'error');
    }
    return ok;
  };

  const draftError = draft && (!draft.start || !draft.end || draft.end <= draft.start) ? t('training.slots.endAfterStart', 'The end must be after the start.') : null;

  const saveDraft = async () => {
    if (!draft || draftError) return;
    const before = slots;
    const slot: TrainingSlot = {
      id: draft.id ?? newTrainingId('slot'),
      weekday: draft.weekday,
      start: draft.start,
      end: draft.end,
      ...(draft.location.trim() ? { location: draft.location.trim().slice(0, TRAINING_LIMITS.SHORT_TEXT_MAX) } : {}),
    };
    const next = normalizeSlots([...slots.filter((s) => s.id !== slot.id), slot]);
    setSlots(next);
    setDraft(null);
    await persist({ slots: next }, () => setSlots(before));
  };

  const removeSlot = async (id: string) => {
    const before = slots;
    const next = slots.filter((s) => s.id !== id);
    setSlots(next);
    await persist({ slots: next }, () => setSlots(before));
  };

  const changePeriod = async (key: 'from' | 'to', value: string) => {
    const before = period;
    const raw = { ...period, [key]: value || undefined };
    if (raw.from && raw.to && raw.to < raw.from) {
      showToast(t('training.slots.periodOrder', 'The end of the period must be after its start.'), 'error');
      return;
    }
    setPeriod(raw);
    await persist({ slotPeriod: normalizeSlotPeriod(raw) }, () => setPeriod(before));
  };

  const addDayOff = async () => {
    if (!offFrom) return;
    const before = daysOff;
    const next = normalizeDaysOff([...daysOff, { from: offFrom, ...(offTo && offTo > offFrom ? { to: offTo } : {}) }]);
    setDaysOff(next);
    setOffFrom('');
    setOffTo('');
    await persist({ daysOff: next }, () => setDaysOff(before));
  };
  const removeDayOff = async (index: number) => {
    const before = daysOff;
    const next = daysOff.filter((_, i) => i !== index);
    setDaysOff(next);
    await persist({ daysOff: next }, () => setDaysOff(before));
  };

  const dateField = `${inputBaseStyle} [color-scheme:dark]`;
  const periodText =
    period.from && period.to
      ? formatAppDateRange(period.from, period.to, language)
      : period.from
        ? t('training.slots.periodFromOnly', 'from {{date}}', { date: formatAppDateRange(period.from, undefined, language) })
        : period.to
          ? t('training.slots.periodToOnly', 'until {{date}}', { date: formatAppDateRange(undefined, period.to, language) })
          : t('training.slots.periodAlways', 'For good');

  return (
    <section ref={sectionRef} aria-labelledby="training-slots-title" className="flex scroll-mt-4 flex-col gap-2" data-testid="settings-slots">
      <h3 id="training-slots-title" className={`${sectionLabelStyle} px-1`}>
        {t('training.slots.title', 'Practice slots')}
      </h3>
      <p className={`${subtextStyle} px-1`}>
        {t('training.slots.hint', 'Your weekly practice times. The calendar shows the slot days with no practice session planned yet, and Home reminds you the day before.')}
      </p>

      {slots.length > 0 && (
        <ul className={groupedListStyle} data-testid="settings-slot-list">
          {slots.map((slot) => (
            <li key={slot.id} className={`${listRowStyle} py-1.5`} data-testid="settings-slot">
              {/* Polish #12: the row itself edits the slot (no separate pencil). */}
              <button
                type="button"
                onClick={() => openDraft({ id: slot.id, weekday: slot.weekday, start: slot.start, end: slot.end, location: slot.location ?? '' })}
                aria-label={t('training.slots.edit', 'Edit {{slot}}', { slot: slotText(slot, language) })}
                className="flex min-h-11 min-w-0 flex-1 flex-col justify-center rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
                data-testid="settings-slot-edit"
              >
                <span className="block text-[16px] font-semibold capitalize text-ink">{slotText(slot, language)}</span>
                {slot.location && <span className="block truncate text-[13px] text-ink-3">{slot.location}</span>}
              </button>
              <button
                type="button"
                onClick={() => void removeSlot(slot.id)}
                disabled={saving}
                aria-label={t('training.slots.remove', 'Remove {{slot}}', { slot: slotText(slot, language) })}
                className={iconButtonDangerStyle}
                data-testid="settings-slot-remove"
              >
                <HiOutlineTrash className="h-5 w-5" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {draft ? (
        <div className={`${cardStyle} flex flex-col gap-3`} data-testid="settings-slot-form">
          <div className="flex flex-col">
            <span id="slot-weekday-label" className={labelStyle}>
              {t('training.slots.weekday', 'Weekday')}
            </span>
            {/* U16: whole 44 px targets - two rows (Ma–To, Pe–Su) on a phone, one row where seven fit. */}
            <div role="group" aria-labelledby="slot-weekday-label" className="grid grid-cols-4 gap-1.5 min-[400px]:grid-cols-7" data-testid="slot-weekdays">
              {weekdays.map((d) => {
                const on = draft.weekday === d.weekday;
                return (
                  <button
                    key={d.weekday}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setDraft({ ...draft, weekday: d.weekday })}
                    className={`${on ? chipSelectedStyle : chipStyle} min-h-11! justify-center px-0! capitalize`}
                    data-testid="slot-weekday"
                  >
                    {d.name}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex min-w-0 flex-col">
              <label htmlFor="slot-start" className={labelStyle}>
                {t('training.slots.start', 'Starts')}
              </label>
              <input id="slot-start" type="time" value={draft.start} onChange={(e) => setDraft({ ...draft, start: e.target.value })} className={dateField} data-testid="slot-start" />
            </div>
            <div className="flex min-w-0 flex-col">
              <label htmlFor="slot-end" className={labelStyle}>
                {t('training.slots.end', 'Ends')}
              </label>
              <input id="slot-end" type="time" value={draft.end} onChange={(e) => setDraft({ ...draft, end: e.target.value })} className={dateField} data-testid="slot-end" />
            </div>
          </div>
          {draftError && (
            <p className={`${fieldErrorStyle} mt-0!`} role="alert">
              {draftError}
            </p>
          )}
          <div className="flex flex-col">
            <label htmlFor="slot-place" className={labelStyle}>
              {t('training.session.place', 'Place')}
            </label>
            <input
              id="slot-place"
              type="text"
              list="slot-place-options"
              value={draft.location}
              maxLength={TRAINING_LIMITS.SHORT_TEXT_MAX}
              onChange={(e) => setDraft({ ...draft, location: e.target.value })}
              placeholder={t('training.session.placePlaceholder', 'e.g. the club pitch')}
              className={inputBaseStyle}
              data-testid="slot-place"
            />
            <datalist id="slot-place-options">
              {places.map((p) => (
                <option key={p} value={p} />
              ))}
            </datalist>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={() => setDraft(null)} className={`${secondaryButtonStyle} flex-1`} data-testid="slot-cancel">
              {t('common.cancel', 'Cancel')}
            </button>
            <button type="button" onClick={() => void saveDraft()} disabled={!!draftError || saving} className={`${primaryButtonStyle} flex-1`} data-testid="slot-save">
              {t('training.slots.save', 'Save slot')}
            </button>
          </div>
        </div>
      ) : (
        slots.length < TRAINING_LIMITS.SLOTS_MAX && (
          <button
            type="button"
            onClick={() => {
              const last = slots[slots.length - 1];
              openDraft({ id: null, // The next slot suggests two days after the last one (Tue -> Thu).
              weekday: last ? ((last.weekday + 1) % 7) + 1 : 2, start: last?.start ?? '17:00', end: last?.end ?? '18:15', location: last?.location ?? '' });
            }}
            className={`${secondaryButtonStyle} self-start`}
            data-testid="settings-slot-add"
          >
            <HiPlus className="h-5 w-5" aria-hidden="true" />
            {t('training.slots.add', 'Add a slot')}
          </button>
        )
      )}

      {/* Polish #12: the period and the days off as two short rows that open in place,
          instead of a long form that is always out (two slots read as a whole page). */}
      {slots.length > 0 && (
        <div className={groupedListStyle} data-testid="settings-slot-extras">
          <button
            type="button"
            onClick={() => setOpenPart((p) => (p === 'period' ? null : 'period'))}
            aria-expanded={openPart === 'period'}
            aria-controls="settings-slot-period"
            className={`${listRowStyle} min-h-[52px] w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action`}
            data-testid="settings-slot-period-toggle"
          >
            <span className="min-w-0 flex-1 text-[16px] font-semibold text-ink">{t('training.slots.period', 'Period')}</span>
            <span className="truncate text-[15px] text-ink-2" data-testid="settings-slot-period-value">
              {periodText}
            </span>
            <HiChevronDown className={`h-5 w-5 flex-shrink-0 text-ink-3 transition-transform ${openPart === 'period' ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
          {openPart === 'period' && (
            <div id="settings-slot-period" className="flex flex-col gap-2 px-4 pt-1 pb-3" data-testid="settings-slot-period">
              <p className={subtextStyle}>{t('training.slots.periodHint', 'Optional, e.g. the season. Leave empty to repeat for good.')}</p>
              <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2">
                <div className="flex min-w-0 flex-col">
                  <label htmlFor="slot-period-from" className={labelStyle}>
                    {t('training.slots.periodFrom', 'From')}
                  </label>
                  <input id="slot-period-from" type="date" value={period.from ?? ''} onChange={(e) => void changePeriod('from', e.target.value)} className={dateField} data-testid="slot-period-from" />
                </div>
                <div className="flex min-w-0 flex-col">
                  <label htmlFor="slot-period-to" className={labelStyle}>
                    {t('training.slots.periodTo', 'Until')}
                  </label>
                  <input id="slot-period-to" type="date" value={period.to ?? ''} onChange={(e) => void changePeriod('to', e.target.value)} className={dateField} data-testid="slot-period-to" />
                </div>
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={() => setOpenPart((p) => (p === 'daysOff' ? null : 'daysOff'))}
            aria-expanded={openPart === 'daysOff'}
            aria-controls="settings-days-off-part"
            className={`${listRowStyle} relative min-h-[52px] w-full text-left before:absolute before:top-0 before:left-4 before:right-0 before:h-px before:bg-hairline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action`}
            data-testid="settings-days-off-toggle"
          >
            <span className="min-w-0 flex-1 text-[16px] font-semibold text-ink">{t('training.slots.daysOff', 'Days off')}</span>
            <span className="truncate text-[15px] text-ink-2" data-testid="settings-days-off-value">
              {daysOff.length === 0 ? t('training.slots.daysOffNone', 'None') : t('training.slots.daysOffCount', '{{count}} days off', { count: daysOff.length })}
            </span>
            <HiChevronDown className={`h-5 w-5 flex-shrink-0 text-ink-3 transition-transform ${openPart === 'daysOff' ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
          {openPart === 'daysOff' && (
            <div id="settings-days-off-part" className="flex flex-col gap-2 px-4 pt-1 pb-3">
              <p className={subtextStyle}>{t('training.slots.daysOffHint', 'Holidays and other breaks: no slot on these days.')}</p>
              {daysOff.length > 0 && (
                <ul className="flex flex-col" data-testid="settings-days-off">
                  {daysOff.map((d, i) => {
                    const text = formatAppDateRange(d.from, d.to, language);
                    return (
                      <li key={`${d.from}-${d.to ?? ''}`} className="flex min-h-11 items-center gap-2" data-testid="settings-day-off">
                        <span className="min-w-0 flex-1 text-[16px] font-semibold text-ink">{text}</span>
                        <button
                          type="button"
                          onClick={() => void removeDayOff(i)}
                          disabled={saving}
                          aria-label={t('training.slots.removeDayOff', 'Remove day off {{date}}', { date: text })}
                          className={iconButtonDangerStyle}
                          data-testid="settings-day-off-remove"
                        >
                          <HiOutlineTrash className="h-5 w-5" aria-hidden="true" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              {daysOff.length < TRAINING_LIMITS.DAYS_OFF_MAX && (
                <>
                  <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2">
                    <div className="flex min-w-0 flex-col">
                      <label htmlFor="day-off-from" className={labelStyle}>
                        {t('training.slots.dayOffFrom', 'Day off (first day)')}
                      </label>
                      <input id="day-off-from" type="date" value={offFrom} onChange={(e) => setOffFrom(e.target.value)} className={dateField} data-testid="day-off-from" />
                    </div>
                    <div className="flex min-w-0 flex-col">
                      <label htmlFor="day-off-to" className={labelStyle}>
                        {t('training.slots.dayOffTo', 'Last day (optional)')}
                      </label>
                      <input id="day-off-to" type="date" value={offTo} min={offFrom || undefined} onChange={(e) => setOffTo(e.target.value)} className={dateField} data-testid="day-off-to" />
                    </div>
                  </div>
                  <button type="button" onClick={() => void addDayOff()} disabled={!offFrom || saving} className={`${secondaryButtonStyle} self-start`} data-testid="day-off-add">
                    <HiPlus className="h-5 w-5" aria-hidden="true" />
                    {t('training.slots.addDayOff', 'Add a day off')}
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
