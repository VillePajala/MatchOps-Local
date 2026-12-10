'use client';

import React, { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiArrowPath, HiMinus, HiOutlinePencil, HiOutlineTag, HiPlus, HiXMark } from 'react-icons/hi2';
import NumericInput from '@/components/NumericInput';
import { cardStyle, chipStyle, iconButtonCancelStyle, iconButtonEditStyle, inlineFieldStyle, labelStyle, linkStyle } from '@/styles/modalStyles';
import { ObjectIcon } from './diagramShapes';
import {
  EQUIPMENT_GROUPS_MAX,
  EQUIPMENT_GROUPS_MIN,
  EQUIPMENT_KINDS,
  diagramEquipment,
  diagramHasKind,
  equipmentGroups,
  kindName,
  syncEquipment,
  type EquipmentKind,
} from './equipment';
import { TRAINING_LIMITS, type DrillDiagram, type DrillEquipment } from './types';

const OWN = 'own';
const FIELD = `${inlineFieldStyle} s1-select appearance-none pr-9! [color-scheme:dark]`;
/** A stepper's well (as the minutes stepper). */
const STEPPER_WELL =
  'flex h-11 flex-none items-center gap-0.5 rounded-[14px] bg-carbon px-0.5 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.10),inset_0_2px_4px_rgb(2_6_23/0.5)]';
const STEP_BUTTON = `${iconButtonEditStyle} min-w-9!`;

/** A type's picture: the diagram's own glyph (a bib has none on the pitch: a vest; an own item: a tag). */
function EquipmentGlyph({ kind }: { kind: EquipmentKind | undefined }) {
  const id = `eq-net-${useId().replace(/:/g, '')}`;
  return (
    <span className="flex h-10 w-10 flex-none items-center justify-center rounded-[12px] bg-[#1f6b3a] shadow-[inset_0_0_0_1px_rgb(255_255_255/0.12)]" aria-hidden="true" data-testid="drill-equipment-icon">
      {!kind ? (
        <HiOutlineTag className="h-5 w-5 text-white/85" />
      ) : kind === 'bib' ? (
        <svg width={26} height={26} viewBox="0 0 26 26">
          <path d="M8 3h3.2a1.8 1.8 0 0 0 3.6 0H18l4 4-3 3-1-1v14H8V9l-1 1-3-3z" fill="#ff7a1a" stroke="#0b1324" strokeWidth={1.2} strokeLinejoin="round" />
        </svg>
      ) : (
        <ObjectIcon type={kind} id={id} />
      )}
    </span>
  );
}

/**
 * Välineet (phase 1 P, owner 2026-12-10; designed in round 2): fixed types
 * with fixed names and the diagram's pictures, filled from the drawing
 * ("Piirroksesta"), a "× ryhmää" multiplier for the drawing's counts, and the
 * coach's own rows. A row the coach changes is theirs: the drawing and the
 * multiplier never overwrite it; where it differs from the drawing a small
 * reset button takes it back to the drawing's count. Counts by −/+ steppers
 * (the number is typed too). "+ Lisää väline": a fixed type or "Oma väline"
 * (free text). Each row counts pieces or "/ pelaaja". The model: equipment.ts.
 * `rows` come in already brought up to date with the diagram (syncEquipment).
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
  /** An own row of a drawn type that no longer says what the drawing says (count or unit). */
  const differs = (r: DrillEquipment) => {
    const d = drawn.find((x) => x.kind === r.kind);
    if (!d) return false;
    const want = d.perPlayer ? 1 : Math.min(999, d.count * groups);
    return r.quantity !== want || !!r.perPlayer !== d.perPlayer;
  };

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
  const setGroups = (n: number) =>
    onChange(syncEquipment(rows, diagram, Math.min(EQUIPMENT_GROUPS_MAX, Math.max(EQUIPMENT_GROUPS_MIN, Math.round(n)))));

  return (
    <div className={`${cardStyle} flex flex-col gap-3`} data-testid="drill-equipment">
      <span id="drill-equipment-label" className={`${labelStyle} mb-0!`}>
        {t('training.drills.equipment', 'Equipment')}
      </span>

      {/* × ryhmää: one clear stepper with what it does under it. */}
      {multipliable && (
        <div className="flex flex-col gap-1.5 rounded-[14px] bg-white/[0.04] p-3 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.06)]" data-testid="drill-equipment-groups">
          <div className="flex items-center gap-3">
            <span id="drill-equipment-groups-label" className="min-w-0 flex-1 text-[16px] font-semibold text-ink">
              {t('training.equipment.groups', '× groups')}
            </span>
            <div role="group" aria-labelledby="drill-equipment-groups-label" className={STEPPER_WELL}>
              <button
                type="button"
                onClick={() => setGroups(groups - 1)}
                disabled={groups <= EQUIPMENT_GROUPS_MIN}
                aria-label={t('training.equipment.groupsLess', 'Fewer groups')}
                className={STEP_BUTTON}
                data-testid="drill-equipment-groups-less"
              >
                <HiMinus className="h-5 w-5" aria-hidden="true" />
              </button>
              <span className="w-8 text-center text-[18px] font-bold tabular-nums text-ink" aria-live="polite" data-testid="drill-equipment-groups-value">
                {groups}
              </span>
              <button
                type="button"
                onClick={() => setGroups(groups + 1)}
                disabled={groups >= EQUIPMENT_GROUPS_MAX}
                aria-label={t('training.equipment.groupsMore', 'More groups')}
                className={STEP_BUTTON}
                data-testid="drill-equipment-groups-more"
              >
                <HiPlus className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
          </div>
          <p className="text-[13px] leading-snug text-ink-3">
            {t('training.equipment.groupsHint', 'The drawing shows one group: its equipment counts times the groups.')}
          </p>
        </div>
      )}

      {rows.length > 0 && (
        <ul className="flex flex-col" aria-labelledby="drill-equipment-label">
          {rows.map((r, i) => {
            const name = rowName(r, i);
            const linked = !r.auto && diagramHasKind(diagram, r.kind);
            const changed = linked && differs(r);
            return (
              <li
                key={i}
                className="flex flex-col gap-2 border-t border-hairline py-3 first:border-t-0 first:pt-0 last:pb-0"
                data-testid="drill-equipment-row"
                data-kind={r.kind ?? OWN}
                data-auto={r.auto ? 'true' : undefined}
              >
                <div className="flex items-center gap-2.5">
                  <EquipmentGlyph kind={r.kind} />
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    {r.auto ? (
                      <span className="min-w-0 flex-1 truncate text-[16px] font-semibold text-ink" data-testid="drill-equipment-name">
                        {name}
                      </span>
                    ) : r.kind ? (
                      <select
                        value={r.kind}
                        onChange={(e) =>
                          update(i, e.target.value === OWN ? { kind: undefined, perPlayer: undefined, type: kindName(t, r.kind as EquipmentKind, 1) } : { kind: e.target.value as EquipmentKind })
                        }
                        aria-label={t('training.drills.equipmentTypeLabel', 'Equipment {{n}}', { n: i + 1 })}
                        className={`${FIELD} min-w-0 flex-1`}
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
                        className={`${inlineFieldStyle} min-w-0 flex-1`}
                        data-testid="drill-equipment-name"
                      />
                    )}
                    {(r.auto || (linked && !changed)) && (
                      <span className="inline-flex items-center gap-1 text-[13px] font-medium text-ink-3" data-testid="drill-equipment-from-diagram">
                        <HiOutlinePencil className="h-3.5 w-3.5" aria-hidden="true" />
                        {t('training.equipment.fromDiagram', 'From the drawing')}
                      </span>
                    )}
                  </div>
                  {/* A row the drawing also has goes back with reset (it would only come back). */}
                  {!r.auto && !linked && (
                    <button
                      type="button"
                      onClick={() => remove(i)}
                      aria-label={t('training.drills.equipmentRemove', 'Remove equipment {{n}}', { n: i + 1 })}
                      className={iconButtonCancelStyle}
                      data-testid="drill-equipment-remove"
                    >
                      <HiXMark className="h-5 w-5" aria-hidden="true" />
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                  <div role="group" aria-label={t('training.drills.equipmentQuantity', 'Quantity {{n}}', { n: i + 1 }) + `: ${name}`} className={STEPPER_WELL}>
                    <button
                      type="button"
                      onClick={() => update(i, { quantity: Math.max(0, r.quantity - 1) })}
                      disabled={r.quantity <= 0}
                      aria-label={t('training.equipment.less', 'Fewer: {{name}}', { name })}
                      className={STEP_BUTTON}
                      data-testid="drill-equipment-less"
                    >
                      <HiMinus className="h-5 w-5" aria-hidden="true" />
                    </button>
                    <NumericInput
                      min={0}
                      max={999}
                      value={r.quantity}
                      onValueChange={(quantity) => {
                        if (quantity !== undefined && quantity !== r.quantity) update(i, { quantity });
                      }}
                      aria-label={t('training.drills.equipmentQuantity', 'Quantity {{n}}', { n: i + 1 }) + `: ${name}`}
                      className="h-9 w-10 bg-transparent text-center text-[17px] font-bold tabular-nums text-ink focus:outline-none focus-visible:rounded-md focus-visible:ring-2 focus-visible:ring-action"
                      data-testid="drill-equipment-quantity"
                    />
                    <button
                      type="button"
                      onClick={() => update(i, { quantity: Math.min(999, r.quantity + 1) })}
                      disabled={r.quantity >= 999}
                      aria-label={t('training.equipment.more', 'More: {{name}}', { name })}
                      className={STEP_BUTTON}
                      data-testid="drill-equipment-more"
                    >
                      <HiPlus className="h-5 w-5" aria-hidden="true" />
                    </button>
                  </div>
                  <select
                    value={r.perPlayer ? 'player' : 'count'}
                    onChange={(e) => update(i, { perPlayer: e.target.value === 'player' ? true : undefined })}
                    aria-label={t('training.equipment.unitLabel', 'Unit: {{name}}', { name })}
                    className={`${FIELD} w-auto! flex-none`}
                    data-testid="drill-equipment-unit"
                  >
                    <option value="count">{t('training.equipment.unitCount', 'pcs')}</option>
                    <option value="player">{t('training.equipment.unitPerPlayer', '/ player')}</option>
                  </select>
                  {/* Round 2: no "by hand" label; a row that differs from the drawing shows only a small reset. */}
                  {changed && (
                    <button
                      type="button"
                      onClick={() => reset(i)}
                      aria-label={t('training.equipment.resetLabel', "Use the drawing's count: {{name}}", { name })}
                      title={t('training.equipment.resetLabel', "Use the drawing's count: {{name}}", { name })}
                      className={iconButtonEditStyle}
                      data-testid="drill-equipment-reset"
                    >
                      <HiArrowPath className="h-5 w-5" aria-hidden="true" />
                    </button>
                  )}
                </div>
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
            className="flex flex-col gap-2 border-t border-hairline pt-3"
            data-testid="drill-equipment-choices"
          >
            <div className="flex flex-wrap gap-2">
              {EQUIPMENT_KINDS.filter((k) => !used.has(k)).map((k) => (
                <button key={k} type="button" onClick={() => add(k)} className={`${chipStyle} min-h-11! gap-1.5! pl-1.5!`} data-testid={`drill-equipment-add-${k}`}>
                  <span className="scale-[0.8]">
                    <EquipmentGlyph kind={k} />
                  </span>
                  {kindLabel(k)}
                </button>
              ))}
              <button type="button" onClick={() => add(OWN)} className={`${chipStyle} min-h-11!`} data-testid="drill-equipment-add-own">
                <HiPlus className="h-4 w-4" aria-hidden="true" />
                {t('training.equipment.own', 'Own item')}
              </button>
            </div>
            <button type="button" onClick={() => setAdding(false)} className={`${linkStyle} min-h-11 self-start px-1 text-[14px]`} data-testid="drill-equipment-add-cancel">
              {t('common.cancel', 'Cancel')}
            </button>
          </div>
        ) : (
          // The add row: the list's own last line, dashed, full width.
          <button
            type="button"
            onClick={() => setAdding(true)}
            aria-expanded={false}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-[14px] border border-dashed border-white/20 text-[15px] font-semibold text-ink-2 transition-colors hover:border-white/35 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
            data-testid="drill-equipment-add"
          >
            <HiPlus className="h-5 w-5" aria-hidden="true" />
            {t('training.drills.equipmentAdd', 'Add equipment')}
          </button>
        ))}
    </div>
  );
}
