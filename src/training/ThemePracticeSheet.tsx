'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiOutlineInformationCircle, HiOutlineScale, HiXMark } from 'react-icons/hi2';
import { useToast } from '@/contexts/ToastProvider';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import DrillPicture from './DrillPicture';
import {
  ModalStickyPrimary,
  Z_LAYER,
  checkboxStyle,
  chipSelectedStyle,
  chipStyle,
  groupedListStyle,
  iconButtonEditStyle,
  inputBaseStyle,
  labelStyle,
  linkStyle,
  quietLinkStyle,
  sectionLabelStyle,
  subtextStyle,
  segmentFixedStyle,
  segmentFixedSelectedStyle,
  segmentTrackStyle,
} from '@/styles/modalStyles';
import { Stepper, minutesText } from './SessionBlocks';
import TrainingModal from './TrainingModal';
import DrillPreviewSheet, { useLongPress } from './DrillPreviewSheet';
import {
  COUNT_CHIPS,
  drillMinutes,
  drillUsage,
  lastThemeDrillIds,
  preTick,
  readTheme,
  shownDrills,
  themeDrillList,
  tickFirst,
  tickedBlocks,
  usageNote,
  type ThemeListContext,
} from './drillBrowse';
import { sessionThemeOptions, splitEvenly } from './sessionBuilder';
import { AgeFilterSelect, ageFilterOptions, type PracticeAge } from './DrillPicker';
import { drillAgeLabel } from './DrillEditor';
import { FOCUS_TAGS_SHOWN, ageKey, parseAgeKey, practiceAgeOf } from './drillLibraryLogic';
import { getStarterDrills } from './starterDrills';
import { useDrills } from './useDrills';
import type { ThemePicks, ThemePracticeValues } from './keptThemePractice';
import { usePracticeTeams } from './usePracticeTeams';
import { DRILL_FOCUS_TAGS, TRAINING_LIMITS, type ActivityBlock, type Drill, type TrainingSession } from './types';

const chip = (on: boolean) => `${on ? chipSelectedStyle : chipStyle} min-h-10 whitespace-nowrap`;
const sameText = (a?: string, b?: string) => !!a && !!b && a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();
/** "Käytetty kerran" reads as the second half of "15 min · käytetty kerran". */
const lowerFirst = (s: string) => s.charAt(0).toLocaleLowerCase() + s.slice(1);

/**
 * "Teemaan sopivat harjoitteet" (plan section 13 #15, reworked by #28 / #29):
 * choose a theme and every drill of the coach's library and the starter drills
 * that suits it is listed - own and most used first - as a tick list. No roles
 * and no fixed order (a coach may start with a game). Some are ticked to fill
 * the practice's length; any row toggles. "Harjoitteita: 3 4 5 6" ticks that
 * many and splits the length evenly; "Jaa aika tasan" splits it over the
 * ticked ones (with Undo). With fewer than three matches the rest of the
 * library follows under "Muut harjoitteet". "Lisää harjoitustapahtumaan" hands the
 * ticked drills (library copies, in list order) to the session editor, where
 * the coach orders them freely. Opened on a practice that already has
 * harjoitteet (owner 2026-12-07), the drills already there show as "Jo
 * harjoituksessa" and are never ticked, and only the minutes left are filled.
 */
export default function ThemePracticeSheet({
  sessions,
  drills,
  starterDrills,
  initialTheme,
  initialMinutes,
  inPractice,
  usedMinutes = 0,
  sessionId,
  title,
  practiceAge = null,
  initialDate,
  kept = null,
  onKeep,
  onStartOver,
  onApply,
  onClose,
}: {
  sessions: readonly TrainingSession[];
  drills: readonly Drill[];
  starterDrills: readonly Drill[];
  initialTheme?: string;
  initialMinutes: number;
  /**
   * The library drills already in the practice (owner 2026-12-07): shown as
   * "jo harjoitustapahtumassa", never ticked, never added twice.
   */
  inPractice?: ReadonlySet<string>;
  /** The minutes the practice's harjoitteet already take: the pre-tick fills only what is left. */
  usedMinutes?: number;
  /** The practice being planned (left out of what the library learned). */
  sessionId?: string;
  /** The sheet's title (default: a new practice from a theme). */
  title?: string;
  /** The practice's age group (#31): the list starts filtered to it. */
  practiceAge?: PracticeAge | null;
  /** A new practice's day: shown first and changed here. Left out for a practice that has one. */
  initialDate?: string;
  /** The choices of a sheet left unfinished, to start from. */
  kept?: ThemePracticeValues | null;
  /** On every change: the choices to keep, or null while they are the starting ones. */
  onKeep?: (values: ThemePracticeValues | null) => void;
  /** Drops the kept choices and opens the sheet afresh. */
  onStartOver?: () => void;
  onApply: (result: { theme: string; minutes: number; blocks: ActivityBlock[]; date?: string }) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const [date, setDate] = useState(kept?.date ?? initialDate ?? '');
  const [theme, setTheme] = useState(kept?.theme ?? initialTheme ?? '');
  const [minutes, setMinutes] = useState(kept?.minutes ?? (initialMinutes > 0 ? initialMinutes : 75));
  const [ageValue, setAgeValue] = useState(() => kept?.ageValue ?? ageKey(practiceAge?.range));
  const ageOptions = useMemo(() => ageFilterOptions(t, practiceAge), [t, practiceAge]);
  // P: the preview sheet over the list owns Escape while it is open (back closes the topmost by itself).
  const [preview, setPreview] = useState<Drill | null>(null);
  useEscapeToClose(true, onClose, !preview);
  useModalHardwareBack(true, onClose);

  const others = useMemo(() => sessions.filter((s) => s.id !== sessionId), [sessions, sessionId]);
  const themeOptions = useMemo(
    () => sessionThemeOptions(others, DRILL_FOCUS_TAGS.map((tag) => t(`training.focus.${tag}`, tag))),
    [others, t],
  );
  // T7 (owner r33): the pills first, wrapping (the first ones and the chosen one, the rest behind
  // "Näytä kaikki (N)", as in the drill form), the choice on its own line, then "Tai kirjoita oma
  // teema". Typing replaces the chosen pill; a pill empties the field.
  const [typed, setTyped] = useState(() => kept?.typed ?? (themeOptions.some((x) => sameText(x, initialTheme)) ? '' : (initialTheme ?? '')));
  const [allThemes, setAllThemes] = useState(false);
  const shownThemes = allThemes ? themeOptions : themeOptions.filter((x, i) => i < FOCUS_TAGS_SHOWN || sameText(x, theme));
  const pickTheme = (x: string) => {
    setTheme(sameText(x, theme) ? '' : x);
    setTyped('');
  };
  const typeTheme = (text: string) => {
    setTyped(text);
    setTheme(text);
  };
  const clearTheme = () => {
    setTheme('');
    setTyped('');
  };
  const ctx = useMemo<ThemeListContext>(
    () => ({
      drills: [...drills, ...starterDrills],
      theme: readTheme(theme),
      usage: drillUsage(others),
      lastTheme: lastThemeDrillIds(others, theme),
      age: parseAgeKey(ageValue),
    }),
    [drills, starterDrills, theme, others, ageValue],
  );
  const list = useMemo(() => themeDrillList(ctx), [ctx]);
  const already = useMemo(() => inPractice ?? new Set<string>(), [inPractice]);
  const used = Math.max(0, usedMinutes);
  /** What is left of the length for the drills ticked here. */
  const left = Math.max(0, minutes - used);
  const shown = useMemo(() => shownDrills(list), [list]);

  // Until the coach touches the list, the pre-tick follows the theme and the length.
  // A new age filter, like a new theme, starts again from the pre-tick.
  const themeKey = `${theme.trim().toLocaleLowerCase()}|${ageValue}`;
  const [touched, setTouched] = useState<ThemePicks | null>(kept?.touched ?? null);
  const picks: ThemePicks = useMemo(
    () => (touched?.themeKey === themeKey ? touched : { themeKey, ticked: preTick(shown, left, ctx.theme, { exclude: already, fallback: used === 0 }), minutes: {} }),
    [touched, themeKey, shown, left, ctx.theme, already, used],
  );
  // Kept on every change, so whatever closes the sheet costs nothing.
  const startRef = useRef<string | null>(null);
  useEffect(() => {
    const values: ThemePracticeValues = { date, theme, typed, minutes, ageValue, touched };
    const now = JSON.stringify(values);
    startRef.current ??= now;
    onKeep?.(!kept && now === startRef.current ? null : values);
  }, [date, theme, typed, minutes, ageValue, touched, kept, onKeep]);
  const ticked = useMemo(() => new Set(picks.ticked), [picks.ticked]);
  const minutesOf = (d: Drill) => picks.minutes[d.id] ?? drillMinutes(d);
  const tickedList = shown.filter((d) => ticked.has(d.id) && !already.has(d.id));
  // The practice's resulting total: what it already has plus the ticked ones.
  const total = used + tickedList.reduce((sum, d) => sum + minutesOf(d), 0);
  const free = shown.filter((d) => !already.has(d.id)).length;

  const longPress = useLongPress((row) => {
    const d = shown.find((x) => x.id === row.dataset.drillId);
    if (d) setPreview(d);
  });

  const toggle = (id: string) =>
    !already.has(id) &&
    setTouched({ ...picks, ticked: ticked.has(id) ? picks.ticked.filter((x) => x !== id) : [...picks.ticked, id] });

  /** `ids` (in list order) get what is left of the length, split evenly (the practice's own harjoitteet keep theirs). */
  const split = (ids: readonly string[], current: readonly number[]) => {
    const shares = splitEvenly(left, ids.length, current);
    return Object.fromEntries(ids.map((id, i) => [id, shares[i]]));
  };

  const chooseCount = (n: number) => {
    const ids = tickFirst(shown, n, ctx.theme, already);
    setTouched({ themeKey, ticked: ids, minutes: { ...picks.minutes, ...split(ids, []) } });
  };

  const splitTicked = () => {
    const before = picks;
    const shares = split(tickedList.map((d) => d.id), tickedList.map(minutesOf));
    // No change, no toast: an identical Kumoa toast would replace the earlier one and undo nothing.
    if (tickedList.every((d) => shares[d.id] === minutesOf(d))) return;
    setTouched({ ...picks, minutes: { ...picks.minutes, ...shares } });
    showToast(t('training.session.splitDone', 'Time split evenly.'), 'info', {
      action: { label: t('training.session.undoRemove', 'Undo'), onClick: () => setTouched(before) },
    });
  };

  const note = (d: Drill): string | null => {
    const n = usageNote(d, ctx.usage, ctx.lastTheme);
    if (n?.kind === 'lastWithTheme') return t('training.picker.lastWithTheme', 'Used last time with this theme');
    if (n?.kind === 'used') return t('training.picker.usedTimes', 'Used {{count}} times', { count: n.count });
    if (n?.kind === 'new') return t('training.picker.neverUsed', 'Not used yet');
    return null;
  };

  /** A row: the whole row toggles (a native checkbox inside its label, at least 56 px tall). */
  const row = (d: Drill) => {
    const inIt = already.has(d.id);
    const n = inIt ? t('training.suggest.inPractice', 'Already in the practice session') : note(d);
    return (
      <li
        key={d.id}
        className="relative flex items-stretch before:absolute before:top-0 before:left-4 before:right-0 before:h-px before:bg-hairline first:before:hidden"
      >
        <label
          {...longPress}
          className={`flex min-h-14 min-w-0 flex-1 items-center gap-3 py-2.5 pl-4 pr-1 select-none [-webkit-touch-callout:none] ${inIt ? 'cursor-default opacity-55' : 'cursor-pointer'}`}
          data-testid="theme-practice-item"
          data-drill-id={d.id}
          data-in-practice={inIt || undefined}
        >
          <input
            type="checkbox"
            className={checkboxStyle}
            checked={!inIt && ticked.has(d.id)}
            disabled={inIt}
            onChange={() => toggle(d.id)}
            data-testid="theme-practice-tick"
          />
          {/* T8: the sharp picture, as every small drill picture (O13). */}
          <DrillPicture diagram={d.diagram} shape="square" fallbackWidth={56} kind={d.category} className="w-14" testId="theme-practice-thumb" />
          <span className="min-w-0 flex-1">
            <span className="line-clamp-2 break-words text-[16px] font-semibold leading-snug text-ink" data-testid="theme-practice-name">
              {d.name}
            </span>
            <span className="block text-[13px] leading-snug text-ink-3" data-testid="theme-practice-meta">
              <span className="whitespace-nowrap tabular-nums">{minutesText(t, minutesOf(d))}</span>
              {drillAgeLabel(t, d) ? ` · ${drillAgeLabel(t, d)}` : ''}
              {n ? ` · ${lowerFirst(n)}` : ''}
            </span>
          </span>
        </label>
        {/* P: the drill before it is ticked (also a long press on the row) */}
        <button
          type="button"
          onClick={() => setPreview(d)}
          aria-label={t('training.picker.preview', 'Show the drill: {{name}}', { name: d.name })}
          className={`${iconButtonEditStyle} my-auto mr-1.5 flex-shrink-0`}
          data-testid="theme-practice-info"
        >
          <HiOutlineInformationCircle className="h-6 w-6" aria-hidden="true" />
        </button>
      </li>
    );
  };

  return (
    <TrainingModal
      title={title ?? t('training.suggest.title', 'Practice session by theme')}
      onClose={onClose}
      closeLabel={t('common.close', 'Close')}
      closeTestId="theme-practice-close"
      zClass={Z_LAYER.modalNested}
      testId="theme-practice"
      footer={
        <div className="border-t border-hairline">
          {/* Polish #1: the even split sits by the total it changes (one row less in the body). */}
          <div className="flex items-center gap-2 px-4 pt-2">
            <p className="min-w-0 flex-1 text-[14px] font-semibold text-ink-2 tabular-nums" aria-live="polite" data-testid="theme-practice-total">
              {t('training.suggest.tickedCount', '{{count}} drills', { count: tickedList.length })}
              {' · '}
              {t('training.session.totalOfPlanned', '{{total}} / {{planned}} min', { total, planned: minutes })}
            </p>
            <button
              type="button"
              className={`${linkStyle} inline-flex min-h-11 flex-shrink-0 items-center gap-1.5 px-3 text-[14px]`}
              disabled={tickedList.length === 0}
              onClick={splitTicked}
              data-testid="theme-practice-split"
            >
              <HiOutlineScale className="h-4 w-4" aria-hidden="true" />
              {t('training.session.splitEven', 'Split the time evenly')}
            </button>
          </div>
          <ModalStickyPrimary
            className="border-t-0! pt-2!"
            disabled={tickedList.length === 0}
            onClick={() => onApply({ theme: theme.trim(), minutes, blocks: tickedBlocks(tickedList, ticked, minutesOf), ...(date ? { date } : {}) })}
            dataTestId="theme-practice-apply"
          >
            {inPractice
              ? t('training.suggest.apply', 'Add to the practice session')
              : t('training.suggest.create', 'Make the practice session')}
          </ModalStickyPrimary>
        </div>
      }
    >
      {kept && onStartOver && (
        <div className="-mb-2 flex flex-wrap items-center justify-between gap-x-2" data-testid="theme-practice-kept">
          <p role="status" className="font-ui text-sm text-ink-2">
            {t('training.suggest.unfinished', 'Unfinished practice session')}
          </p>
          <button type="button" onClick={onStartOver} className={`${quietLinkStyle} px-1!`} data-testid="theme-practice-start-over">
            {t('newGameSetupModal.startOver', 'Start over')}
          </button>
        </div>
      )}
      {/* The day is the coach's to see and change: it was put on today without a word. */}
      {initialDate !== undefined && (
        <div className="flex items-center justify-between gap-3">
          <label htmlFor="theme-practice-date" className={`${labelStyle} mb-0!`}>
            {t('training.session.date', 'Date')}
          </label>
          <input
            id="theme-practice-date"
            type="date"
            required
            value={date}
            onChange={(e) => e.target.value && setDate(e.target.value)}
            className={`${inputBaseStyle} w-auto! [color-scheme:dark]`}
            data-testid="theme-practice-date"
          />
        </div>
      )}
      {/* Theme (T7): the pills, the choice, then an own theme */}
      <div className="flex flex-col">
        <span id="theme-practice-theme-label" className={labelStyle}>
          {t('training.session.theme', 'Theme')}
        </span>
        <div role="group" aria-labelledby="theme-practice-theme-label" className="flex flex-wrap gap-2" data-testid="theme-practice-chips">
          {shownThemes.map((x) => {
            const on = sameText(x, theme);
            return (
              <button key={x} type="button" className={chip(on)} aria-pressed={on} onClick={() => pickTheme(x)} data-testid="theme-practice-chip">
                {x}
              </button>
            );
          })}
          {themeOptions.length > shownThemes.length && (
            <button
              type="button"
              onClick={() => setAllThemes(true)}
              aria-expanded={false}
              className={`${linkStyle} min-h-10 px-2 text-[14px]`}
              data-testid="theme-practice-chips-all"
            >
              {t('training.drills.focusShowAll', 'Show all ({{count}})', { count: themeOptions.length })}
            </button>
          )}
        </div>
        {theme.trim() && (
          <div className="mt-2 flex min-h-11 items-center gap-1 pl-1" data-testid="theme-practice-chosen">
            <p className="min-w-0 flex-1 text-[15px] text-ink-2">
              {t('training.suggest.chosenTheme', 'Chosen theme:')} <span className="break-words font-semibold text-ink">{theme.trim()}</span>
            </p>
            <button
              type="button"
              onClick={clearTheme}
              aria-label={t('training.suggest.clearTheme', 'Clear the theme')}
              className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
              data-testid="theme-practice-chosen-clear"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/[0.06] text-ink-2" aria-hidden="true">
                <HiXMark className="h-4 w-4" />
              </span>
            </button>
          </div>
        )}
        <label htmlFor="theme-practice-theme" className={`${labelStyle} mt-3`}>
          {t('training.suggest.ownTheme', 'Or write your own theme')}
        </label>
        <input
          id="theme-practice-theme"
          type="text"
          value={typed}
          maxLength={TRAINING_LIMITS.SHORT_TEXT_MAX}
          onChange={(e) => typeTheme(e.target.value)}
          placeholder={t('training.suggest.ownThemePlaceholder', 'e.g. 1v1')}
          className={inputBaseStyle}
          data-testid="theme-practice-input"
        />
      </div>

      {/* Polish #1: the ages and the length share one row (two half-empty rows before). The ages
          (#31) start on the practice's age group and never empty the list. */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2" data-testid="theme-practice-settings-row">
        <AgeFilterSelect value={ageValue} onChange={setAgeValue} options={ageOptions} testId="theme-practice-age" />
        <div className="flex items-center gap-2">
          <span className="text-[14px] font-medium text-ink-2">{t('training.session.planned', 'Session length')}</span>
          <Stepper value={minutes} onChange={(n) => setMinutes(Math.max(15, n))} min={15} label={t('training.session.planned', 'Session length')} testId="theme-practice-minutes" />
        </div>
      </div>
      {list.ageFellBack && theme.trim() && (
        <p className={`${subtextStyle} px-1`} role="status" data-testid="theme-practice-age-note">
          {t('training.picker.ageNone', 'No drills for {{ages}} – showing all.', {
            ages: ageOptions.find((o) => o.value === ageValue)?.label ?? ageValue,
          })}
        </p>
      )}

      {/* Polish #1: "how many drills?" in words, the numbers as one joined control, and what a tap does. */}
      {shown.length > 0 && (
        <div className="flex flex-col gap-1.5" data-testid="theme-practice-count-row">
          <div className="flex items-center gap-3">
            <span id="theme-practice-count-label" className="min-w-0 flex-1 text-[15px] font-semibold text-ink">
              {t('training.suggest.countQuestion', 'How many drills?')}
            </span>
            <div role="group" aria-labelledby="theme-practice-count-label" className={`${segmentTrackStyle} flex-shrink-0`}>
              {COUNT_CHIPS.map((n) => {
                const on = tickedList.length === n;
                return (
                  <button
                    key={n}
                    type="button"
                    className={`${on ? segmentFixedSelectedStyle : segmentFixedStyle} min-w-[44px]!`}
                    aria-pressed={on}
                    disabled={n > free}
                    onClick={() => chooseCount(n)}
                    data-testid={`theme-practice-count-${n}`}
                  >
                    {n}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* The tick list */}
      {!theme.trim() ? (
        <p className={`${subtextStyle} px-1 py-4 text-center`} data-testid="theme-practice-hint">
          {t('training.suggest.pickTheme', 'Choose a theme to see the drills that suit it, your own and the starter drills.')}
        </p>
      ) : shown.length === 0 ? (
        <p className={`${subtextStyle} px-1 py-4 text-center`} data-testid="theme-practice-empty">
          {t('training.suggest.none', 'Your library has no drills to suggest yet.')}
        </p>
      ) : (
        <>
          <section aria-labelledby="theme-practice-matching-title" className="flex flex-col gap-2" data-testid="theme-practice-matching">
            <h3 id="theme-practice-matching-title" className={`${sectionLabelStyle} px-1`}>
              {t('training.suggest.matching', 'Drills that suit the theme')}
            </h3>
            {list.matching.length > 0 ? (
              <ul className={groupedListStyle}>{list.matching.map(row)}</ul>
            ) : (
              <p className={`${subtextStyle} px-1`} data-testid="theme-practice-no-matches">
                {t('training.suggest.noMatches', 'None of your drills suits this theme yet.')}
              </p>
            )}
          </section>
          {list.others.length > 0 && (
            <section aria-labelledby="theme-practice-others-title" className="flex flex-col gap-2" data-testid="theme-practice-others">
              <h3 id="theme-practice-others-title" className={`${sectionLabelStyle} px-1`}>
                {t('training.suggest.others', 'Other drills')}
              </h3>
              <ul className={groupedListStyle}>{list.others.map(row)}</ul>
            </section>
          )}
        </>
      )}
      {preview && (
        <DrillPreviewSheet
          drill={preview}
          addDisabledText={already.has(preview.id) ? t('training.suggest.inPractice', 'Already in the practice session') : undefined}
          onAdd={() => {
            // Adding = ticking it here (the sheet's own button adds the ticked ones).
            if (!ticked.has(preview.id)) toggle(preview.id);
            setPreview(null);
          }}
          onClose={() => setPreview(null)}
        />
      )}
    </TrainingModal>
  );
}

/**
 * "Uusi harjoitustapahtuma teemasta" from the Treenit tab, with the coach's library and
 * the starter drills. Loaded with this sheet's chunk (T8), so Home does not
 * carry the starter drills.
 */
export function ThemePracticeFromLibrary({
  locale,
  teamId,
  ...props
}: { locale?: string; teamId?: string } & Omit<React.ComponentProps<typeof ThemePracticeSheet>, 'drills' | 'starterDrills' | 'practiceAge'>) {
  const { drills } = useDrills();
  const starterDrills = useMemo(() => getStarterDrills(locale), [locale]);
  // The new practice's team, else the one age group all the coach's teams share (#31).
  const teams = usePracticeTeams();
  const practiceAge = useMemo(() => practiceAgeOf(teams, teamId, locale), [teams, teamId, locale]);
  return <ThemePracticeSheet {...props} drills={drills} starterDrills={starterDrills} practiceAge={practiceAge} />;
}
