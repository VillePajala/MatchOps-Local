'use client';

import React, { useId, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiArrowPath, HiMinus, HiOutlinePencil, HiOutlineSquaresPlus, HiOutlineTag, HiPlus, HiXMark } from 'react-icons/hi2';
import NumericInput from '@/components/NumericInput';
import { linkStyle } from '@/styles/modalStyles';
import { MagnetDisc, ObjectIcon } from './diagramShapes';
import {
  EQUIPMENT_GROUPS_MAX,
  EQUIPMENT_GROUPS_MIN,
  diagramEquipment,
  diagramHasKind,
  equipmentGroups,
  equipmentText,
  kindIconType,
  kindName,
  kindsFor,
  syncEquipment,
  type DiagramEquipment,
  type EquipmentKind,
} from './equipment';
import { LABEL_NO_BREAK, softHyphenate } from './softHyphen';
import type { GameType } from '@/types/game';
import { TRAINING_LIMITS, courtOf, type DrillDiagram, type DrillEquipment } from './types';

const OWN = 'own';
const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action';
/** A dark well (the steppers): the editor's magnet sheet language, round. */
const WELL = 'bg-[#0b1222] shadow-[inset_0_0_0_1px_rgb(255_255_255/0.07)]';
/** A stepper's − / + (the app's 44 px target; a little narrow so the name keeps its room on a phone). */
const ROW_STEP = `flex h-11 w-[38px] flex-none items-center justify-center rounded-full text-ink-2 hover:text-ink disabled:opacity-35 ${FOCUS}`;

/**
 * An own item's name: a one-row text area that grows to fit, so a long name wraps onto the next
 * line instead of being cut (owner r11: "tekstit leikkaantuvat" with a lot of equipment). Enter
 * does not start a new line (a name is one line of text).
 */
function WrapNameInput(props: Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange' | 'value'> & {
  value: string;
  onValue: (v: string) => void;
}) {
  const { value, onValue, ...rest } = props;
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    if (el.scrollHeight > 0) el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      onChange={(e) => onValue(e.target.value.replace(/[\r\n]+/g, ' '))}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.preventDefault();
      }}
      {...rest}
    />
  );
}
const HEAD_STEP = `flex h-11 w-11 flex-none items-center justify-center rounded-full text-ink-2 hover:text-ink disabled:opacity-35 ${FOCUS}`;
/** The fixed types the quick-add magnets offer first (the rest are under "Lisää…"). */
const QUICK_KINDS: readonly EquipmentKind[] = ['bib', 'marker', 'hurdle', 'pole', 'cone', 'ball', 'goal_small', 'ladder'];
const QUICK_MAX = 4;

/**
 * A type's picture on a round magnet - the same face as the drawing editor's
 * magnet sheet (MagnetDisc), with the diagram's own glyph (a bib has none on
 * the pitch: a vest; an own item: a tag).
 */
function EquipmentGlyph({ kind, px, glyph, testId }: { kind: EquipmentKind | undefined; px: number; glyph: number; testId?: string }) {
  const id = `eq-net-${useId().replace(/:/g, '')}`;
  let inner: React.ReactNode;
  if (!kind) inner = <HiOutlineTag className="text-white/85" style={{ width: glyph * 0.8, height: glyph * 0.8 }} />;
  else if (kind === 'bib')
    inner = (
      <svg width={glyph} height={glyph} viewBox="0 0 26 26">
        <path d="M8 3h3.2a1.8 1.8 0 0 0 3.6 0H18l4 4-3 3-1-1v14H8V9l-1 1-3-3z" fill="#ff7a1a" stroke="#0b1324" strokeWidth={1.2} strokeLinejoin="round" />
      </svg>
    );
  else inner = <ObjectIcon type={kindIconType(kind)} id={id} px={glyph} />;
  return (
    <MagnetDisc px={px} testId={testId}>
      {inner}
    </MagnetDisc>
  );
}

/** A magnet button of the quick-add row (as on the editor's sheet: the disc, the name under it). */
function AddMagnet({ label, onClick, testId, children, ariaLabel }: { label: string; onClick: () => void; testId: string; children: React.ReactNode; ariaLabel?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      className={`flex min-w-0 max-w-[64px] flex-1 basis-0 flex-col items-center gap-[5px] rounded-[16px] text-[11px] font-semibold leading-tight tracking-[-0.01em] text-ink-2 hover:text-ink ${FOCUS}`}
      data-testid={testId}
    >
      {children}
      <span className={`max-w-full text-center ${LABEL_NO_BREAK}`}>{softHyphenate(label)}</span>
    </button>
  );
}

/** One chip of the summary line: a type's total (own items one by one). */
interface SummaryChip {
  key: string;
  kind: EquipmentKind | undefined;
  quantity: number;
  perPlayer: boolean;
  byHand: boolean;
  label: string;
}

/**
 * Välineet (phase 1 P, owner 2026-12-10; round 3 design C; round 4, owner
 * 2026-12-11: the drawing editor's magnet language - round magnet glyphs, the
 * same navy card, chips and 44 px steppers):
 * a header with the title and the "× N ryhmää" multiplier, a summary line of
 * chips (each type's total, "1 / pelaaja" where per player), a short hint, then
 * compact rows: the type's picture, its name, where it comes from ("Piirros
 * 4 × 3", "Käsin (piirros 12)", "Lisätty", "Oma väline"), a −/+ count, the unit
 * (kpl ↔ / pelaaja), and remove - or, on a row the coach changed away from the
 * drawing, a reset back to the drawing's count (the only sign of "by hand":
 * the subline and the reset). Last, a quick-add row of magnets like the
 * editor's sheet: a few common types, "Oma väline" (free text) and "Lisää…"
 * (every type).
 *
 * Fixed types have fixed names and the diagram's pictures and are filled from
 * the drawing; the multiplier counts the drawing's things; a row the coach
 * changes is theirs (the drawing and the multiplier never overwrite it). The
 * model: equipment.ts. `rows` come in already brought up to date with the
 * diagram (syncEquipment).
 */
export default function EquipmentEditor({
  rows,
  diagram,
  court,
  onChange,
}: {
  rows: DrillEquipment[];
  diagram: DrillDiagram | null;
  /** The drill's sport (owner r18; default: its drawing's): a futsal drill offers the futsal ball. */
  court?: GameType;
  onChange: (rows: DrillEquipment[]) => void;
}) {
  const sport = court ?? courtOf(diagram);
  const { t } = useTranslation();
  const [adding, setAdding] = useState(false);
  const groups = equipmentGroups(rows);
  const drawn = diagramEquipment(diagram);
  // The multiplier only means something for counted things on the drawing (a ball each is already per player).
  const multipliable = drawn.some((d) => !d.perPlayer);
  const kindLabel = (kind: EquipmentKind) => {
    const name = kindName(t, kind, 1);
    return name.charAt(0).toLocaleUpperCase() + name.slice(1);
  };
  const rowName = (r: DrillEquipment, i: number) =>
    r.kind ? kindLabel(r.kind) : r.type.trim() || t('training.drills.equipmentTypeLabel', 'Equipment {{n}}', { n: i + 1 });
  const drawnOf = (r: DrillEquipment): DiagramEquipment | undefined => drawn.find((x) => x.kind === r.kind);
  /** What the drawing asks for (count x groups; a ball each is 1 / player). */
  const wanted = (d: DiagramEquipment) => (d.perPlayer ? 1 : Math.min(999, d.count * groups));
  /** An own row of a drawn type that no longer says what the drawing says (count or unit). */
  const differs = (r: DrillEquipment) => {
    const d = drawnOf(r);
    if (!d) return false;
    return r.quantity !== wanted(d) || !!r.perPlayer !== d.perPlayer;
  };
  const perPlayerText = t('training.equipment.unitPerPlayer', '/ player');
  /** The drawing's count as words: "Piirros 4 × 3", "Piirros 4", "Piirros: 1 / pelaaja". */
  const drawnText = (d: DiagramEquipment) =>
    d.perPlayer
      ? t('training.equipment.srcDrawnPerPlayer', 'Drawing: 1 {{unit}}', { unit: perPlayerText })
      : groups > 1
        ? t('training.equipment.srcDrawnTimes', 'Drawing {{n}} × {{groups}}', { n: d.count, groups })
        : t('training.equipment.srcDrawn', 'Drawing {{n}}', { n: d.count });

  /** A change by hand: the row is the coach's own from now on (an auto row stops following the drawing). */
  const update = (i: number, patch: Partial<DrillEquipment>) =>
    onChange(
      rows.map((r, j) => {
        if (j !== i) return r;
        const { auto: _auto, ...own } = r;
        return { ...own, ...patch };
      }),
    );
  const remove = (i: number) => onChange(syncEquipment(rows.filter((_, j) => j !== i), diagram, groups));
  /** Reset: the row follows the drawing again, in its place. */
  const reset = (i: number) =>
    onChange(syncEquipment(rows.map((r, j) => (j === i && r.kind ? { type: '', kind: r.kind, quantity: 0, auto: true as const } : r)), diagram, groups));
  const add = (kind: EquipmentKind | typeof OWN) => {
    setAdding(false);
    const row: DrillEquipment = kind === OWN ? { type: '', quantity: 1 } : { type: '', kind, quantity: 1 };
    onChange([...rows, { ...row, ...(groups > 1 ? { groups } : {}) }]);
    if (kind === OWN) requestAnimationFrame(() => document.getElementById(`drill-equipment-own-${rows.length}`)?.focus());
  };
  const used = new Set(rows.map((r) => r.kind).filter(Boolean));
  // The drill's sport (owner r18): a futsal drill offers the futsal ball, no ball or corner flag.
  const offered = kindsFor(sport);
  const free = offered.filter((k) => !used.has(k));
  const quick = QUICK_KINDS.map((k) => (k === 'ball' && sport === 'futsal' ? 'futsal_ball' : k)).filter((k) => !used.has(k)).slice(0, QUICK_MAX);
  const setGroups = (n: number) =>
    onChange(syncEquipment(rows, diagram, Math.min(EQUIPMENT_GROUPS_MAX, Math.max(EQUIPMENT_GROUPS_MIN, Math.round(n)))));

  // The summary line: one chip per type (its rows' total; per player apart), own items one by one.
  const summary: SummaryChip[] = [];
  rows.forEach((r, i) => {
    if (!r.kind && !r.type.trim()) return;
    const linked = !r.auto && diagramHasKind(diagram, r.kind);
    const byHand = linked && differs(r);
    const key = r.kind ? `${r.kind}${r.perPlayer ? ':pp' : ''}` : `own:${i}`;
    const at = summary.find((c) => c.key === key);
    if (at) {
      at.quantity = Math.min(999, at.quantity + r.quantity);
      at.byHand ||= byHand;
      at.label = equipmentText(t, { ...r, quantity: at.quantity });
    } else {
      summary.push({ key, kind: r.kind, quantity: r.quantity, perPlayer: !!r.perPlayer, byHand, label: equipmentText(t, r) });
    }
  });

  const groupsLabelId = 'drill-equipment-groups-label';
  return (
    <div className="s1-list flex flex-col pb-1.5 pt-3.5" data-testid="drill-equipment">
      {/* The header: the title and "× N ryhmää" beside it. */}
      <div className="flex min-h-11 items-center gap-2.5 pl-4 pr-3.5">
        <h3 id="drill-equipment-label" className="min-w-0 flex-1 font-display text-[24px] font-bold leading-none text-ink">
          {t('training.drills.equipment', 'Equipment')}
        </h3>
        {multipliable && (
          <div role="group" aria-labelledby={groupsLabelId} className={`flex h-11 flex-none items-center rounded-full ${WELL}`} data-testid="drill-equipment-groups">
            <span id={groupsLabelId} className="sr-only">
              {t('training.equipment.groups', '× groups')}
            </span>
            <button
              type="button"
              onClick={() => setGroups(groups - 1)}
              disabled={groups <= EQUIPMENT_GROUPS_MIN}
              aria-label={t('training.equipment.groupsLess', 'Fewer groups')}
              className={HEAD_STEP}
              data-testid="drill-equipment-groups-less"
            >
              <HiMinus className="h-4 w-4" aria-hidden="true" />
            </button>
            <span className="flex items-baseline gap-1 whitespace-nowrap text-[14px] font-semibold text-ink-2" aria-live="polite">
              <span className="text-[17px] font-extrabold text-ink">
                ×&nbsp;<span data-testid="drill-equipment-groups-value">{groups}</span>
              </span>
              {t('training.equipment.groupsUnit', 'groups')}
            </span>
            <button
              type="button"
              onClick={() => setGroups(groups + 1)}
              disabled={groups >= EQUIPMENT_GROUPS_MAX}
              aria-label={t('training.equipment.groupsMore', 'More groups')}
              className={HEAD_STEP}
              data-testid="drill-equipment-groups-more"
            >
              <HiPlus className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      {/* The summary line ("Välineet kassiin"): each type's total, for packing the bag. */}
      {summary.length > 0 && (
        <>
        <p id="drill-equipment-summary-label" className="px-4 pb-2 pt-3.5 text-[11.5px] font-semibold uppercase tracking-[0.08em] text-ink-3">
          {t('training.equipment.summaryLabel', 'In the bag')}
        </p>
        <ul aria-labelledby="drill-equipment-summary-label" className="flex flex-wrap gap-1.5 px-3 pb-2.5" data-testid="drill-equipment-summary">
          {summary.map((c) => (
            <li
              key={c.key}
              className={`flex h-[34px] flex-none items-center gap-1.5 rounded-full bg-white/[0.05] pl-[3px] pr-[11px] text-[15px] font-bold tabular-nums text-ink ${
                c.byHand ? 'shadow-[inset_0_0_0_1px_rgb(255_178_36/0.5)]' : 'shadow-[inset_0_0_0_1px_rgb(255_255_255/0.07)]'
              }`}
              data-testid="drill-equipment-sum"
              data-kind={c.kind ?? OWN}
            >
              <span className="sr-only">{c.label}</span>
              <EquipmentGlyph kind={c.kind} px={28} glyph={18} />
              <span aria-hidden="true">{c.quantity}</span>
              {c.perPlayer && (
                <small className="ml-0.5 text-[11px] font-semibold text-ink-3" aria-hidden="true">
                  {perPlayerText}
                </small>
              )}
            </li>
          ))}
        </ul>
        </>
      )}
      {multipliable && (
        <p className="px-4 pb-2 text-[12.5px] leading-snug text-ink-3" data-testid="drill-equipment-hint">
          {t('training.equipment.groupsHint', 'The drawing shows one group: its equipment counts times the groups.')}
        </p>
      )}

      {rows.length > 0 && (
        <ul className="mt-1 flex flex-col" aria-labelledby="drill-equipment-label">
          {rows.map((r, i) => {
            const name = rowName(r, i);
            const linked = !r.auto && diagramHasKind(diagram, r.kind);
            const changed = linked && differs(r);
            const d = drawnOf(r);
            const fromDrawing = !!d && (r.auto || (linked && !changed));
            const unitText = r.perPlayer ? perPlayerText : t('training.equipment.unitCount', 'pcs');
            let source: React.ReactNode;
            if (fromDrawing && d) {
              source = (
                <span className="flex min-w-0 items-center gap-1 text-ink-3" data-testid="drill-equipment-from-diagram">
                  <HiOutlinePencil className="h-3 w-3 flex-none" aria-hidden="true" />
                  <span className="break-words [overflow-wrap:anywhere]">{drawnText(d)}</span>
                </span>
              );
            } else if (changed && d) {
              source = (
                <span className="flex min-w-0 items-start gap-1 text-[#ffc76b]" data-testid="drill-equipment-by-hand">
                  <span className="mt-[5px] h-1.5 w-1.5 flex-none rounded-full bg-[#ffc76b]" aria-hidden="true" />
                  <span className="line-clamp-2">
                    {t('training.equipment.srcByHand', 'By hand (drawing {{drawn}})', {
                      drawn: d.perPlayer ? `1 ${perPlayerText}` : wanted(d),
                    })}
                  </span>
                </span>
              );
            } else {
              source = (
                <span className="text-ink-3" data-testid="drill-equipment-source">
                  {r.kind ? t('training.equipment.srcAdded', 'Added') : t('training.equipment.own', 'Own item')}
                </span>
              );
            }
            return (
              // Owner r11 ("tekstit leikkaantuvat"): the name keeps room for two lines (>= 15rem with the
              // icon); where the counts do not fit beside it (a phone) they go under it, right-aligned,
              // so the steppers stand in one column on every row.
              <li
                key={i}
                className="flex min-h-16 flex-wrap items-center gap-x-1.5 gap-y-1 py-1.5 pl-3 pr-1 shadow-[inset_0_1px_0_rgb(255_255_255/0.06)]"
                data-testid="drill-equipment-row"
                data-kind={r.kind ?? OWN}
                data-auto={r.auto ? 'true' : undefined}
              >
                <div className="flex min-w-[15rem] flex-1 items-center gap-1.5" data-testid="drill-equipment-what">
                <EquipmentGlyph kind={r.kind} px={42} glyph={27} testId="drill-equipment-icon" />
                <div className="ml-1 mr-0.5 flex min-w-0 flex-1 flex-col gap-0.5">
                  {r.auto ? (
                    <span
                      // A fixed type's name breaks only at its seam; an own item's free text may break anywhere (never off the row).
                      className={`text-[15px] font-semibold leading-tight text-ink ${r.kind ? LABEL_NO_BREAK : 'break-words [overflow-wrap:anywhere]'}`}
                      data-testid="drill-equipment-name"
                    >
                      {softHyphenate(name)}
                    </span>
                  ) : r.kind ? (
                    // A fixed type the coach added: the name is the type, changeable in place (or to an own item).
                    // The name shows as wrapping text (never cut); the select lies invisibly over it.
                    <span className="relative flex min-h-7 min-w-0 items-center rounded-md focus-within:ring-2 focus-within:ring-action">
                      <span aria-hidden="true" className={`text-[15px] font-semibold leading-tight text-ink ${LABEL_NO_BREAK}`}>
                        {softHyphenate(kindLabel(r.kind))}
                      </span>
                      <select
                        value={r.kind}
                        onChange={(e) =>
                          update(i, e.target.value === OWN ? { kind: undefined, perPlayer: undefined, type: kindName(t, r.kind as EquipmentKind, 1) } : { kind: e.target.value as EquipmentKind })
                        }
                        aria-label={t('training.drills.equipmentTypeLabel', 'Equipment {{n}}', { n: i + 1 })}
                        className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0 focus:outline-none"
                        data-testid="drill-equipment-kind"
                      >
                        {/* A row of a kind the sport does not offer (made before the sport changed) keeps it as a choice. */}
                        {(r.kind && !offered.includes(r.kind) ? [...offered, r.kind] : offered).map((k) => (
                          <option key={k} value={k}>
                            {kindLabel(k)}
                          </option>
                        ))}
                        <option value={OWN}>{t('training.equipment.own', 'Own item')}</option>
                      </select>
                    </span>
                  ) : (
                    <WrapNameInput
                      id={`drill-equipment-own-${i}`}
                      value={r.type}
                      onValue={(type) => update(i, { type })}
                      placeholder={t('training.drills.equipmentType', 'e.g. a set of bibs')}
                      aria-label={t('training.drills.equipmentTypeLabel', 'Equipment {{n}}', { n: i + 1 })}
                      maxLength={TRAINING_LIMITS.SHORT_TEXT_MAX}
                      className={`block min-h-7 w-full min-w-0 resize-none overflow-hidden rounded-none bg-transparent py-[4px] text-[15px] font-semibold leading-tight text-ink shadow-[inset_0_-1px_0_rgb(255_255_255/0.18)] placeholder:font-normal placeholder:text-ink-3 ${FOCUS}`}
                      data-testid="drill-equipment-name"
                    />
                  )}
                  <span className="flex min-w-0 text-[11.5px] font-medium leading-tight">{source}</span>
                </div>
                </div>
                <div className="ml-auto flex flex-none items-center gap-1.5" data-testid="drill-equipment-counts">
                <div role="group" aria-label={t('training.drills.equipmentQuantity', 'Quantity {{n}}', { n: i + 1 }) + `: ${name}`} className={`flex h-11 flex-none items-center rounded-full ${WELL}`}>
                  <button
                    type="button"
                    onClick={() => update(i, { quantity: Math.max(0, r.quantity - 1) })}
                    disabled={r.quantity <= 0}
                    aria-label={t('training.equipment.less', 'Fewer: {{name}}', { name })}
                    className={ROW_STEP}
                    data-testid="drill-equipment-less"
                  >
                    <HiMinus className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <NumericInput
                    min={0}
                    max={999}
                    value={r.quantity}
                    onValueChange={(quantity) => {
                      if (quantity !== undefined && quantity !== r.quantity) update(i, { quantity });
                    }}
                    aria-label={t('training.drills.equipmentQuantity', 'Quantity {{n}}', { n: i + 1 }) + `: ${name}`}
                    className="h-9 w-7 bg-transparent text-center text-[16px] font-bold tabular-nums text-ink focus:outline-none focus-visible:rounded-md focus-visible:ring-2 focus-visible:ring-action"
                    data-testid="drill-equipment-quantity"
                  />
                  <button
                    type="button"
                    onClick={() => update(i, { quantity: Math.min(999, r.quantity + 1) })}
                    disabled={r.quantity >= 999}
                    aria-label={t('training.equipment.more', 'More: {{name}}', { name })}
                    className={ROW_STEP}
                    data-testid="drill-equipment-more"
                  >
                    <HiPlus className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
                {/* The unit: one tap turns pieces into "/ pelaaja" and back. */}
                <button
                  type="button"
                  onClick={() => update(i, { perPlayer: r.perPlayer ? undefined : true })}
                  aria-label={`${t('training.equipment.unitLabel', 'Unit: {{name}}', { name })}, ${unitText}`}
                  aria-pressed={!!r.perPlayer}
                  className={`flex h-11 min-w-[80px] flex-none items-center justify-center whitespace-nowrap rounded-full px-2.5 text-[13px] font-semibold ${FOCUS} ${
                    r.perPlayer
                      ? 'bg-action/[0.13] text-ink shadow-[inset_0_0_0_1.5px_rgb(255_178_36/0.6)]'
                      : 'bg-white/[0.05] text-ink-2 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.09)]'
                  }`}
                  data-testid="drill-equipment-unit"
                  data-unit={r.perPlayer ? 'player' : 'count'}
                >
                  {unitText}
                </button>
                {changed ? (
                  // A row changed away from the drawing: reset, in the place of remove (it would only come back).
                  <button
                    type="button"
                    onClick={() => reset(i)}
                    aria-label={t('training.equipment.resetLabel', "Use the drawing's count: {{name}}", { name })}
                    title={t('training.equipment.resetLabel', "Use the drawing's count: {{name}}", { name })}
                    className={`flex h-11 w-[34px] flex-none items-center justify-center rounded-full text-[#ffc76b] hover:bg-white/[0.06] ${FOCUS}`}
                    data-testid="drill-equipment-reset"
                  >
                    <HiArrowPath className="h-[18px] w-[18px]" aria-hidden="true" />
                  </button>
                ) : !r.auto && !linked ? (
                  <button
                    type="button"
                    onClick={() => remove(i)}
                    aria-label={t('training.drills.equipmentRemove', 'Remove equipment {{n}}', { n: i + 1 })}
                    className={`flex h-11 w-[34px] flex-none items-center justify-center rounded-full text-ink-3 hover:bg-white/[0.06] hover:text-ink ${FOCUS}`}
                    data-testid="drill-equipment-remove"
                  >
                    <HiXMark className="h-[18px] w-[18px]" aria-hidden="true" />
                  </button>
                ) : (
                  // The drawing's own row goes with the drawing (a removed one would only come back).
                  <span className="w-[34px] flex-none" aria-hidden="true" />
                )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {rows.length < TRAINING_LIMITS.LIST_MAX && (
        <div className="px-1.5 pb-1 pt-3 shadow-[inset_0_1px_0_rgb(255_255_255/0.06)]">
          <p id="drill-equipment-add-label" className="px-2.5 pb-2.5 text-[12px] font-semibold text-ink-3">
            {t('training.drills.equipmentAdd', 'Add equipment')}
          </p>
          {adding ? (
            // Every type not on the list yet, as magnets; "Oma väline"; cancel.
            <div role="group" aria-labelledby="drill-equipment-add-label" className="flex flex-col gap-2" data-testid="drill-equipment-choices">
              <div className="grid grid-cols-5 gap-x-1 gap-y-3 [&>button]:max-w-none">
                {free.map((k) => (
                  <AddMagnet key={k} label={kindLabel(k)} onClick={() => add(k)} testId={`drill-equipment-add-${k}`}>
                    <EquipmentGlyph kind={k} px={48} glyph={30} />
                  </AddMagnet>
                ))}
                <AddMagnet label={t('training.equipment.own', 'Own item')} onClick={() => add(OWN)} testId="drill-equipment-add-own">
                  <EquipmentGlyph kind={undefined} px={48} glyph={30} />
                </AddMagnet>
              </div>
              <button type="button" onClick={() => setAdding(false)} className={`${linkStyle} min-h-11 self-start px-2.5 text-[14px]`} data-testid="drill-equipment-add-cancel">
                {t('common.cancel', 'Cancel')}
              </button>
            </div>
          ) : (
            // The quick-add magnets (as on the editor's sheet): a few common types, "Oma väline", "Lisää…".
            <div role="group" aria-labelledby="drill-equipment-add-label" className="flex justify-between gap-0.5 px-0.5 pb-1" data-testid="drill-equipment-quick">
              {quick.map((k) => (
                <AddMagnet key={k} label={kindLabel(k)} onClick={() => add(k)} testId={`drill-equipment-quick-${k}`}>
                  <EquipmentGlyph kind={k} px={52} glyph={32} />
                </AddMagnet>
              ))}
              <AddMagnet label={t('training.equipment.own', 'Own item')} onClick={() => add(OWN)} testId="drill-equipment-quick-own">
                <EquipmentGlyph kind={undefined} px={52} glyph={32} />
              </AddMagnet>
              <AddMagnet
                label={t('training.equipment.addShort', 'More…')}
                ariaLabel={t('training.drills.equipmentAdd', 'Add equipment')}
                onClick={() => setAdding(true)}
                testId="drill-equipment-add"
              >
                <MagnetDisc px={52}>
                  <HiOutlineSquaresPlus className="h-[22px] w-[22px] text-[#e2e8f0]" />
                </MagnetDisc>
              </AddMagnet>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
