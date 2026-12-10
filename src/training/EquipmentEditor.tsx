'use client';

import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiMinus, HiPlus, HiXMark } from 'react-icons/hi2';
import NumericInput from '@/components/NumericInput';
import {
  cardStyle,
  chipStyle,
  iconButtonCancelStyle,
  iconButtonEditStyle,
  inlineFieldStyle,
  labelStyle,
  linkStyle,
  neutralBadgeStyle,
  secondaryButtonStyle,
} from '@/styles/modalStyles';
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
/** The groups stepper's well (as the minutes stepper). */
const STEPPER_WELL =
  'flex h-11 items-center gap-0.5 rounded-[14px] bg-carbon px-0.5 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.10),inset_0_2px_4px_rgb(2_6_23/0.5)]';

/**
 * Välineet (phase 1 P, owner 2026-12-10): fixed types with fixed names, filled
 * from the drawing ("Piirroksesta"), a "× ryhmää" multiplier for the drawing's
 * counts, and the coach's own rows. A row the coach changes is theirs: the
 * drawing and the multiplier never overwrite it ("käsin", with "Palauta" back
 * to the drawing's count). "+ Lisää väline": a fixed type or "Oma väline"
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
  // The multiplier only means something for counted things on the drawing (a ball each is already per player).
  const multipliable = diagramEquipment(diagram).some((d) => !d.perPlayer);
  const kindLabel = (kind: EquipmentKind) => {
    const name = kindName(t, kind, 1);
    return name.charAt(0).toLocaleUpperCase() + name.slice(1);
  };
  const rowName = (r: DrillEquipment, i: number) =>
    r.kind ? kindLabel(r.kind) : r.type.trim() || t('training.drills.equipmentTypeLabel', 'Equipment {{n}}', { n: i + 1 });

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
  /** "Palauta": the row follows the drawing again, in its place. */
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
    <div className={`${cardStyle} flex flex-col gap-2`} data-testid="drill-equipment">
      <span id="drill-equipment-label" className={`${labelStyle} mb-0!`}>
        {t('training.drills.equipment', 'Equipment')}
      </span>

      {multipliable && (
        <div className="flex flex-col gap-1" data-testid="drill-equipment-groups">
          <div className="flex items-center gap-3">
            <span id="drill-equipment-groups-label" className="min-w-0 flex-1 text-[15px] font-medium text-ink-2">
              {t('training.equipment.groups', '× groups')}
            </span>
            <div role="group" aria-labelledby="drill-equipment-groups-label" className={STEPPER_WELL}>
              <button
                type="button"
                onClick={() => setGroups(groups - 1)}
                disabled={groups <= EQUIPMENT_GROUPS_MIN}
                aria-label={t('training.equipment.groupsLess', 'Fewer groups')}
                className={iconButtonEditStyle}
                data-testid="drill-equipment-groups-less"
              >
                <HiMinus className="h-5 w-5" aria-hidden="true" />
              </button>
              <span className="w-8 text-center text-[17px] font-semibold tabular-nums text-ink" aria-live="polite" data-testid="drill-equipment-groups-value">
                {groups}
              </span>
              <button
                type="button"
                onClick={() => setGroups(groups + 1)}
                disabled={groups >= EQUIPMENT_GROUPS_MAX}
                aria-label={t('training.equipment.groupsMore', 'More groups')}
                className={iconButtonEditStyle}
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
            return (
              <li
                key={i}
                className="flex flex-col gap-2 border-t border-hairline py-2.5 first:border-t-0 first:pt-0"
                data-testid="drill-equipment-row"
                data-kind={r.kind ?? OWN}
                data-auto={r.auto ? 'true' : undefined}
              >
                <div className="flex items-center gap-2">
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
                  {/* A row the drawing also has goes back with "Palauta" (it would only come back). */}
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
                <div className="flex flex-wrap items-center gap-2">
                  <NumericInput
                    min={0}
                    max={999}
                    value={r.quantity}
                    onValueChange={(quantity) => {
                      if (quantity !== undefined && quantity !== r.quantity) update(i, { quantity });
                    }}
                    aria-label={t('training.drills.equipmentQuantity', 'Quantity {{n}}', { n: i + 1 }) + `: ${name}`}
                    className={`${inlineFieldStyle} w-16! flex-none text-center tabular-nums`}
                    data-testid="drill-equipment-quantity"
                  />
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
                  {r.auto && (
                    <span className={neutralBadgeStyle} data-testid="drill-equipment-from-diagram">
                      {t('training.equipment.fromDiagram', 'From the drawing')}
                    </span>
                  )}
                  {linked && (
                    <>
                      <span className={neutralBadgeStyle} data-testid="drill-equipment-manual">
                        {t('training.equipment.manual', 'by hand')}
                      </span>
                      <button
                        type="button"
                        onClick={() => reset(i)}
                        aria-label={t('training.equipment.resetLabel', 'Use the drawing\'s count: {{name}}', { name })}
                        className={`${linkStyle} min-h-11 px-1 text-[14px]`}
                        data-testid="drill-equipment-reset"
                      >
                        {t('training.equipment.reset', 'Reset')}
                      </button>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {rows.length < TRAINING_LIMITS.LIST_MAX &&
        (adding ? (
          <div role="group" aria-label={t('training.drills.equipmentAdd', 'Add equipment')} className="flex flex-wrap gap-2" data-testid="drill-equipment-choices">
            {EQUIPMENT_KINDS.filter((k) => !used.has(k)).map((k) => (
              <button key={k} type="button" onClick={() => add(k)} className={`${chipStyle} min-h-11!`} data-testid={`drill-equipment-add-${k}`}>
                {kindLabel(k)}
              </button>
            ))}
            <button type="button" onClick={() => add(OWN)} className={`${chipStyle} min-h-11!`} data-testid="drill-equipment-add-own">
              <HiPlus className="h-4 w-4" aria-hidden="true" />
              {t('training.equipment.own', 'Own item')}
            </button>
            <button type="button" onClick={() => setAdding(false)} className={`${linkStyle} min-h-11 px-2 text-[14px]`} data-testid="drill-equipment-add-cancel">
              {t('common.cancel', 'Cancel')}
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setAdding(true)}
            aria-expanded={false}
            className={`${secondaryButtonStyle} min-h-11! self-start px-4! text-sm!`}
            data-testid="drill-equipment-add"
          >
            <HiPlus className="h-5 w-5" aria-hidden="true" />
            {t('training.drills.equipmentAdd', 'Add equipment')}
          </button>
        ))}
    </div>
  );
}
