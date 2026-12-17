import type { useTranslation } from 'react-i18next';
import type { PointListKind } from './types';

/** The English fallbacks of the list headings (the FI ones live in the locale file). */
export const POINT_LIST_FALLBACK: Record<PointListKind, string> = {
  goals: 'Key points',
  technical: 'Technical content',
  tactical: 'Tactical content',
};

/** A harjoite's list heading (O10): "Painopisteet", "Tekninen sisältö" or "Taktinen sisältö". */
export const pointListLabel = (t: ReturnType<typeof useTranslation>['t'], kind: PointListKind): string =>
  t(`training.pointsHeading.${kind}`, POINT_LIST_FALLBACK[kind]);
