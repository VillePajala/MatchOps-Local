'use client';

import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  FIELD_SIZES,
  PRESETS_BY_SIZE,
  getDefaultPresetIdForSize,
  getPresetById,
  type FormationPreset,
} from '@/config/formationPresets';
import { chipSelectedStyle, chipStyle, labelStyle } from '@/styles/modalStyles';

/** The formation drawn as dots, our goal at the bottom: a number code alone says nothing to many coaches. */
const FormationDots = ({ preset, selected }: { preset: FormationPreset; selected: boolean }) => (
  <svg viewBox="0 0 60 76" aria-hidden="true" className="h-[76px] w-[60px]">
    <rect x="1" y="1" width="58" height="74" rx="7" fill="rgb(255 255 255 / 0.04)" stroke="rgb(255 255 255 / 0.2)" />
    <path d="M1 38h58" stroke="rgb(255 255 255 / 0.14)" />
    {preset.positions.map((p, i) => (
      <circle key={i} cx={5 + p.relX * 50} cy={5 + p.relY * 62} r="3.6" className={selected ? 'fill-action' : 'fill-ink'} />
    ))}
    <circle cx="30" cy="69" r="3.6" fill="none" strokeWidth="1.6" className={selected ? 'stroke-action' : 'stroke-ink'} />
  </svg>
);

interface PlanFormationFieldsProps {
  /** A formation preset id. */
  value: string;
  onChange: (presetId: string) => void;
}

/** The match format (8v8) and the formation inside it. A new format starts from its usual formation. */
export default function PlanFormationFields({ value, onChange }: PlanFormationFieldsProps) {
  const { t } = useTranslation();
  const size = getPresetById(value)?.fieldSize ?? '8v8';
  return (
    <div className="space-y-3" data-testid="plan-formation">
      <div role="group" aria-labelledby="plan-formation-format">
        <p id="plan-formation-format" className={labelStyle}>{t('setupWizard.formatLabel', 'Format')}</p>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(3.125rem,1fr))] gap-1.5">
          {FIELD_SIZES.map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={s === size}
              onClick={() => s !== size && onChange(getDefaultPresetIdForSize(s))}
              className={`${s === size ? chipSelectedStyle : chipStyle} min-h-11! justify-center px-1!`}
            >
              {s}
            </button>
          ))}
        </div>
      </div>
      <div role="group" aria-labelledby="plan-formation-formation">
        <p id="plan-formation-formation" className={labelStyle}>{t('newGameSetupModal.formationLabel', 'Formation')}</p>
        <div className="grid grid-cols-2 gap-2">
          {PRESETS_BY_SIZE[size].map((preset) => {
            const selected = preset.id === value;
            return (
              <button
                key={preset.id}
                type="button"
                aria-pressed={selected}
                aria-label={t(preset.labelKey, preset.name)}
                onClick={() => onChange(preset.id)}
                data-testid={`formation-${preset.id}`}
                className={`flex flex-col items-center gap-1.5 whitespace-nowrap rounded-2xl px-1 py-2.5 text-[min(0.875rem,4.6vw)] font-semibold tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-action ${
                  selected
                    ? 'bg-action/[0.12] text-ink shadow-[inset_0_0_0_1.5px_var(--color-action)]'
                    : 'bg-white/[0.03] text-ink-2 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.14)] hover:bg-white/[0.07]'
                }`}
              >
                <FormationDots preset={preset} selected={selected} />
                {preset.name}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
