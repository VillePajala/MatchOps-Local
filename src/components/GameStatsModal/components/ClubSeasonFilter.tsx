import React from 'react';
import { useTranslation } from 'react-i18next';
import { HiCog6Tooth } from 'react-icons/hi2';
import { selectStyle, modalCloseButtonStyle } from '@/styles/modalStyles';

interface ClubSeasonFilterProps {
  /** Lets a caller's <label htmlFor> reach the select. */
  id?: string;
  selectedSeason: string;
  onChange: (season: string) => void;
  seasons: string[];
  isLoading: boolean;
  onOpenSettings: () => void;
}

/**
 * Club Season Filter Component
 *
 * Reusable season filter dropdown with settings gear icon.
 * Works before the coach has set a season start: the default (15 November,
 * clubSeasonDefaults.ts) applies until then.
 * Used in both Player tab and Overall tab for consistent season filtering UI.
 */
export const ClubSeasonFilter: React.FC<ClubSeasonFilterProps> = ({
  id,
  selectedSeason,
  onChange,
  seasons,
  isLoading,
  onOpenSettings,
}) => {
  const { t } = useTranslation();

  return (
    <div className="flex items-center gap-2 min-w-0">
      <select
        id={id}
        value={selectedSeason}
        onChange={(e) => onChange(e.target.value)}
        disabled={isLoading}
        className={`${selectStyle} flex-1 min-w-0 ${
          isLoading ? 'opacity-50 cursor-not-allowed' : ''
        }`}
      >
        <option value="all">{t('playerStats.allPeriods', 'All Periods')}</option>
        {seasons.map(season => (
          <option key={season} value={season}>
            {season === 'off-season'
              ? t('playerStats.offPeriod', 'Off-Period')
              : `${t('common.year', 'Year')} ${season}`
            }
          </option>
        ))}
      </select>
      <button
        onClick={onOpenSettings}
        className={`${modalCloseButtonStyle} flex`}
        aria-label={t('playerStats.configurePeriodDates', 'Configure Period Dates')}
      >
        <HiCog6Tooth className="w-5 h-5" />
      </button>
    </div>
  );
};
