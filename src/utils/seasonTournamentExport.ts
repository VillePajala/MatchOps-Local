import type { Season, Tournament } from '@/types';
import logger from '@/utils/logger';
import { downloadBlob } from '@/utils/downloadBlob';

const triggerDownload = (data: string, filename: string, type: string): void => {
  downloadBlob(new Blob([data], { type }), filename);
};

export const exportSeasonsJson = (seasons: Season[]): void => {
  const json = JSON.stringify(seasons, null, 2);
  triggerDownload(json, 'seasons.json', 'application/json');
};

export const exportTournamentsJson = (tournaments: Tournament[]): void => {
  const json = JSON.stringify(tournaments, null, 2);
  triggerDownload(json, 'tournaments.json', 'application/json');
};

export const importSeasonsJson = (json: string): Season[] | null => {
  try {
    const data = JSON.parse(json);
    return Array.isArray(data) ? (data as Season[]) : null;
  } catch (error) {
    logger.warn('Failed to parse seasons JSON', { error });
    return null;
  }
};

export const importTournamentsJson = (json: string): Tournament[] | null => {
  try {
    const data = JSON.parse(json);
    return Array.isArray(data) ? (data as Tournament[]) : null;
  } catch (error) {
    logger.warn('Failed to parse tournaments JSON', { error });
    return null;
  }
};

