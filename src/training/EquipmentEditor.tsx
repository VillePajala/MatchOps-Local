'use client';

import React, { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiArrowPath, HiMinus, HiOutlinePencil, HiOutlineTag, HiPlus, HiXMark } from 'react-icons/hi2';
import NumericInput from '@/components/NumericInput';
import { chipStyle, linkStyle } from '@/styles/modalStyles';
import { ObjectIcon } from './diagramShapes';
import {
  EQUIPMENT_GROUPS_MAX,
  EQUIPMENT_GROUPS_MIN,
  EQUIPMENT_KINDS,
  diagramEquipment,
  diagramHasKind,
  equipmentGroups,
  equipmentText,
  kindName,
  syncEquipment,
  type DiagramEquipment,
  type EquipmentKind,
} from './equipment';
import { TRAINING_LIMITS, type DrillDiagram, type DrillEquipment } from './types';

const OWN = 'own';
const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action';
/** A dark well (the steppers, round 3 design C). */
const WELL = 'bg-[#0b1222] shadow-[inset_0_0_0_1px_rgb(255_255_255/0.07)]';
/** A row's stepper button: 44 px tall, narrow (the row has to keep the name readable on a 360 px phone). */
const ROW_STEP = `flex h-11 w-7 flex-none items-center justify-center rounded-[12px] text-ink-3 hover:text-ink disabled:opacity-35 ${FOCUS}`;
const HEAD_STEP = `flex h-11 w-10 flex-none items-center justify-center rounded-full text-ink-2 hover:text-ink disabled:opacity-35 ${FOCUS}`;
/** The fixed types the quick-add row offers first (the rest are under "+ Lisää"). */
const QUICK_KINDS: readonly EquipmentKind[] = ['bib', 'marker', 'hurdle', 'pole', 'cone', 'ball', 'goal_small'];
const QUICK_MAX = 3;

/** A type's picture: the diagram's own glyph (a bib has none on the pitch: a vest; an own item: a tag). */
function EquipmentGlyph({ kind, size = 'row' }: { kind: EquipmentKind | undefined; size?: 'row' | 'chip' }) {
  const id = `eq-net-${useId().replace(/:/g, '')}`;
  const own = !kind;
  const box =
    size === 'row'
      ? `h-[34px] w-[34px] rounded-[10px] ${own ? 'bg-[#1e293b]' : 'bg-[#1f6b3a]'} shadow-[inset_0_0_0_1px_rgb(255_255_255/0.12)]`
      : 'h-6 w-6';
  return (
    <span className={`flex flex-none items-center justify-center ${box}`} aria-hidden="true" data-testid={size === 'row' ? 'drill-equipment-icon' : undefined}>
      <span className={size === 'row' ? 'scale-[0.85]' : 'scale-[0.72]'}>
        {own ? (
          <HiOutlineTag className="h-6 w-6 text-white/85" />
        ) : kind === 'bib' ? (
          <svg width={26} height={26} viewBox="0 0 26 26">
            <path d="M8 3h3.2a1.8 1.8 0 0 0 3.6 0H18l4 4-3 3-1-1v14H8V9l-1 1-3-3z" fill="#ff7a1a" stroke="#0b1324" strokeWidth={1.2} strokeLinejoin="round" />
          </svg>
        ) : (
          <ObjectIcon type={kind} id={id} />
        )}
      </span>
    </span>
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
 * Välineet (phase 1 P, owner 2026-12-10; round 3 design C, owner 2026-12-10):
 * a header with the title and the "× N ryhmää" multiplier, a summary line of
 * chips (each type's total, "1 / pelaaja" where per player), a short hint, then
 * compact rows: the type's picture, its name, where it comes from ("Piirros
 * 4 × 3", "Käsin (piirros 12)", "Lisätty", "Oma väline"), a −/+ count, the unit
 * (kpl ↔ / pelaaja), and remove - or, on a row the coach changed away from the
 * drawing, a reset back to the drawing's count (the only sign of "by hand":
 * the subline and the reset). Last, a quick-add chip row: "+ Lisää" (every
 * type), a few common types and "Oma…" (free text).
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
  onChange,
}: {
  rows: DrillEquipment[];
  diagram: DrillDiagram | null;
  onChange: (rows: DrillEquipment[]) => void;
}) {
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
  const free = EQUIPMENT_KINDS.filter((k) => !used.has(k));
  const quick = QUICK_KINDS.filter((k) => !used.has(k)).slice(0, QUICK_MAX);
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
    <div className="s1-list flex flex-col pb-1 pt-3.5" data-testid="drill-equipment">
      {/* The header: the title and "× N ryhmää" beside it. */}
      <div className="flex min-h-11 items-center gap-2.5 px-3.5">
        <h3 id="drill-equipment-label" className="min-w-0 flex-1 font-display text-[22px] font-bold leading-none text-ink">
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
            <span className="flex items-baseline gap-1 whitespace-nowrap px-0.5 text-[14px] font-semibold text-ink-2" aria-live="polite">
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
        <ul aria-label={t('training.equipment.summaryLabel', 'In the bag')} className="flex flex-wrap gap-1 px-2.5 pb-2.5 pt-3" data-testid="drill-equipment-summary">
          {summary.map((c) => (
            <li
              key={c.key}
              className={`flex h-8 flex-none items-center gap-0.5 rounded-full bg-white/[0.06] pl-0.5 pr-2 text-[15px] font-bold tabular-nums text-ink ${
                c.byHand ? 'shadow-[inset_0_0_0_1px_rgb(255_178_36/0.45)]' : 'shadow-[inset_0_0_0_1px_rgb(255_255_255/0.07)]'
              }`}
              data-testid="drill-equipment-sum"
              data-kind={c.kind ?? OWN}
            >
              <span className="sr-only">{c.label}</span>
              <EquipmentGlyph kind={c.kind} size="chip" />
              <span aria-hidden="true">{c.quantity}</span>
              {c.perPlayer && (
                <small className="ml-0.5 text-[11px] font-semibold text-ink-3" aria-hidden="true">
                  {perPlayerText}
                </small>
              )}
            </li>
          ))}
        </ul>
      )}
      {multipliable && (
        <p className="px-3.5 pb-1.5 text-[12.5px] leading-snug text-ink-3" data-testid="drill-equipment-hint">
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
                  <span className="truncate">{drawnText(d)}</span>
                </span>
              );
            } else if (changed && d) {
              source = (
                <span className="flex min-w-0 items-center gap-1 text-[#ffc76b]" data-testid="drill-equipment-by-hand">
                  <span className="h-1.5 w-1.5 flex-none rounded-full bg-[#ffc76b]" aria-hidden="true" />
                  <span className="truncate">
                    {t('training.equipment.srcByHand', 'By hand (drawing {{drawn}})', {
                      drawn: d.perPlayer ? `1 ${perPlayerText}` : wanted(d),
                    })}
                  </span>
                </span>
              );
            } else {
              source = (
                <span className="truncate text-ink-3" data-testid="drill-equipment-source">
                  {r.kind ? t('training.equipment.srcAdded', 'Added') : t('training.equipment.own', 'Own item')}
                </span>
              );
            }
            return (
              <li
                key={i}
                className="flex min-h-[60px] items-center gap-1 py-1 pl-3 pr-1 shadow-[inset_0_1px_0_rgb(255_255_255/0.06)]"
                data-testid="drill-equipment-row"
                data-kind={r.kind ?? OWN}
                data-auto={r.auto ? 'true' : undefined}
              >
                <EquipmentGlyph kind={r.kind} />
                <div className="ml-1 mr-0.5 flex min-w-0 flex-1 flex-col">
                  {r.auto ? (
                    <span className="truncate text-[15px] font-semibold leading-tight text-ink" data-testid="drill-equipment-name">
                      {name}
                    </span>
                  ) : r.kind ? (
                    // A fixed type the coach added: the name is the type, changeable in place (or to an own item).
                    <select
                        value={r.kind}
                        onChange={(e) =>
                          update(i, e.target.value === OWN ? { kind: undefined, perPlayer: undefined, type: kindName(t, r.kind as EquipmentKind, 1) } : { kind: e.target.value as EquipmentKind })
                        }
                        aria-label={t('training.drills.equipmentTypeLabel', 'Equipment {{n}}', { n: i + 1 })}
                        className={`min-h-7 w-full min-w-0 cursor-pointer appearance-none truncate rounded-md bg-transparent text-[15px] font-semibold leading-tight text-ink [color-scheme:dark] ${FOCUS}`}
                        data-testid="drill-equipment-kind"
                      >
                        {EQUIPMENT_KINDS.map((k) => (
                          <option key={k} value={k}>
                            {kindLabel(k)}
                          </option>
                        ))}
                        <option value={OWN}>{t('training.equipment.own', 'Own item')}</option>
                      </select>
                  ) : (
                    <input
                      id={`drill-equipment-own-${i}`}
                      type="text"
                      value={r.type}
                      onChange={(e) => update(i, { type: e.target.value })}
                      placeholder={t('training.drills.equipmentType', 'e.g. a set of bibs')}
                      aria-label={t('training.drills.equipmentTypeLabel', 'Equipment {{n}}', { n: i + 1 })}
                      maxLength={TRAINING_LIMITS.SHORT_TEXT_MAX}
                      className={`min-h-7 w-full min-w-0 rounded-none bg-transparent text-[15px] font-semibold leading-tight text-ink shadow-[inset_0_-1px_0_rgb(255_255_255/0.18)] placeholder:font-normal placeholder:text-ink-3 ${FOCUS}`}
                      data-testid="drill-equipment-name"
                    />
                  )}
                  <span className="mt-0.5 flex min-w-0 text-[11.5px] font-medium leading-tight">{source}</span>
                </div>
                <div role="group" aria-label={t('training.drills.equipmentQuantity', 'Quantity {{n}}', { n: i + 1 }) + `: ${name}`} className={`flex h-11 flex-none items-center rounded-[12px] ${WELL}`}>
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
                  className={`flex h-11 min-w-[44px] flex-none items-center justify-center whitespace-nowrap rounded-[12px] px-1.5 text-[13px] font-semibold ${FOCUS} ${
                    r.perPlayer
                      ? 'bg-action/[0.12] text-ink shadow-[inset_0_0_0_1px_rgb(255_178_36/0.35)]'
                      : 'bg-white/[0.05] text-ink-2 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.08)]'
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
                    className={`flex h-11 w-7 flex-none items-center justify-center rounded-[12px] text-[#ffc76b] hover:bg-white/[0.06] ${FOCUS}`}
                    data-testid="drill-equipment-reset"
                  >
                    <HiArrowPath className="h-[18px] w-[18px]" aria-hidden="true" />
                  </button>
                ) : !r.auto && !linked ? (
                  <button
                    type="button"
                    onClick={() => remove(i)}
                    aria-label={t('training.drills.equipmentRemove', 'Remove equipment {{n}}', { n: i + 1 })}
                    className={`flex h-11 w-7 flex-none items-center justify-center rounded-[12px] text-ink-3 hover:bg-white/[0.06] hover:text-ink ${FOCUS}`}
                    data-testid="drill-equipment-remove"
                  >
                    <HiXMark className="h-[18px] w-[18px]" aria-hidden="true" />
                  </button>
                ) : (
                  // The drawing's own row goes with the drawing (a removed one would only come back).
                  <span className="w-7 flex-none" aria-hidden="true" />
                )}
              </li>
            );
          })}
        </ul>
      )}

      {rows.length < TRAINING_LIMITS.LIST_MAX &&
        (adding ? (
          <div
            role="group"
            aria-label={t('training.drills.equipmentAdd', 'Add equipment')}
            className="flex flex-col gap-2 px-3 pb-2 pt-2.5 shadow-[inset_0_1px_0_rgb(255_255_255/0.06)]"
            data-testid="drill-equipment-choices"
          >
            <div className="flex flex-wrap gap-2">
              {free.map((k) => (
                <button key={k} type="button" onClick={() => add(k)} className={`${chipStyle} min-h-11! gap-1! pl-2!`} data-testid={`drill-equipment-add-${k}`}>
                  <EquipmentGlyph kind={k} size="chip" />
                  {kindLabel(k)}
                </button>
              ))}
              <button type="button" onClick={() => add(OWN)} className={`${chipStyle} min-h-11! gap-1! pl-2!`} data-testid="drill-equipment-add-own">
                <EquipmentGlyph kind={undefined} size="chip" />
                {t('training.equipment.own', 'Own item')}
              </button>
            </div>
            <button type="button" onClick={() => setAdding(false)} className={`${linkStyle} min-h-11 self-start px-1 text-[14px]`} data-testid="drill-equipment-add-cancel">
              {t('common.cancel', 'Cancel')}
            </button>
          </div>
        ) : (
          // The quick-add row: "+ Lisää" (every type), a few common types, "Oma…".
          <div
            role="group"
            aria-label={t('training.drills.equipmentAdd', 'Add equipment')}
            className="flex gap-2 overflow-x-auto px-3 pb-2 pt-2.5 shadow-[inset_0_1px_0_rgb(255_255_255/0.06)] [scrollbar-width:none]"
            data-testid="drill-equipment-quick"
          >
            <button
              type="button"
              onClick={() => setAdding(true)}
              aria-expanded={false}
              aria-label={t('training.drills.equipmentAdd', 'Add equipment')}
              className={`${chipStyle} min-h-11! flex-none gap-1! pl-3! font-semibold! text-ink!`}
              data-testid="drill-equipment-add"
            >
              <HiPlus className="h-[18px] w-[18px]" aria-hidden="true" />
              {t('training.equipment.addShort', 'Add')}
            </button>
            {quick.map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => add(k)}
                className={`${chipStyle} min-h-11! flex-none gap-1! pl-2! font-semibold!`}
                data-testid={`drill-equipment-quick-${k}`}
              >
                <EquipmentGlyph kind={k} size="chip" />
                {kindLabel(k)}
              </button>
            ))}
            <button
              type="button"
              onClick={() => add(OWN)}
              aria-label={t('training.equipment.own', 'Own item')}
              className={`${chipStyle} min-h-11! flex-none gap-1! pl-2! font-semibold!`}
              data-testid="drill-equipment-quick-own"
            >
              <EquipmentGlyph kind={undefined} size="chip" />
              {t('training.equipment.ownShort', 'Own…')}
            </button>
          </div>
        ))}
    </div>
  );
}
