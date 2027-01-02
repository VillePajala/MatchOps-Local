'use client';

import React, { useState, useMemo, useId } from 'react';
import { CollapsibleModalHeader, ModalStickyPrimary, ModalSwitch, modalContainerStyle, cardStyle, labelStyle, inputBaseStyle, selectStyle, textareaStyle, inputErrorStyle, segmentTrackStyle, segmentStyle, segmentSelectedStyle, errorBoxStyle, infoBoxStyle } from '@/styles/modalStyles';
import { useHardwareBackSubLevel } from '@/hooks/useModalHardwareBack';
import { useTranslation } from 'react-i18next';
import { Tournament, Player, TournamentSeries, GameType, Gender } from '@/types';
import { UseMutationResult, useQuery } from '@tanstack/react-query';
import { queryKeys } from '@/config/queryKeys';
import { getAppSettings, DEFAULT_CLUB_SEASON_START_DATE, DEFAULT_CLUB_SEASON_END_DATE } from '@/utils/appSettings';
import { useDataStore } from '@/hooks/useDataStore';
import { AGE_GROUPS } from '@/config/gameOptions';
import { ageGroupLabel } from '@/utils/ageGroupLabel';
import { createLogger } from '@/utils/logger';
import TournamentSeriesManager, { type SeriesUsage } from './TournamentSeriesManager';
import { getSavedGames } from '@/utils/savedGames';
import { getDataStore } from '@/datastore/factory';
import { getClubSeasonForDate } from '@/utils/clubSeason';
import { HiOutlineDocumentText } from 'react-icons/hi2';
import { MODAL_BACKDROP, Z_LAYER, secondaryButtonStyle } from '@/styles/modalStyles';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import VenueInput from '@/components/VenueInput';
import ConfirmationModal from '@/components/ConfirmationModal';
import { useKnownVenues } from '@/hooks/useKnownVenues';
import { useCompetitionVenueUpdate } from '@/hooks/useCompetitionVenueUpdate';
import { sameVenue, venueFromCompetition, type GameVenue } from '@/utils/competitionVenue';
import NumericInput from '@/components/NumericInput';
import OpponentListEditor from '@/components/OpponentListEditor';
import { useOpponentSuggestions } from '@/hooks/useOpponentSuggestions';
import type { TranslationKey } from '@/i18n-types';

const logger = createLogger('TournamentDetailsModal');

interface TournamentDetailsModalProps {
  isOpen: boolean;
  onClose: () => void;
  mode: 'create' | 'edit';
  tournament?: Tournament | null;
  masterRoster: Player[];
  addTournamentMutation?: UseMutationResult<Tournament | null, Error, Partial<Tournament> & { name: string }, unknown>;
  updateTournamentMutation?: UseMutationResult<Tournament | null, Error, Tournament, unknown>;
  /** Opens this competition's report (offered once it has a played game). */
  onOpenReport?: () => void;
  /** The report is open above this sheet: Escape and back belong to it. */
  reportOpen?: boolean;
}

const TournamentDetailsModal: React.FC<TournamentDetailsModalProps> = ({
  isOpen,
  onClose,
  mode,
  tournament,
  masterRoster,
  addTournamentMutation,
  updateTournamentMutation,
  onOpenReport,
  reportOpen = false,
}) => {
  const { t } = useTranslation();
  const { userId } = useDataStore();

  // Fetch app settings for club season configuration (user-scoped)
  const { data: settings } = useQuery({
    queryKey: [...queryKeys.settings.detail(), userId],
    queryFn: () => getAppSettings(userId),
    staleTime: Infinity, // Settings rarely change during session
  });

  // Which games and teams use each level (review 7.15), archived teams included -
  // a level they point at must not be removed.
  // Re-read on every open: the check must see games saved since the cache was filled.
  const { data: savedGamesForUsage, isSuccess: gamesUsageLoaded, isError: gamesUsageFailed } = useQuery({
    queryKey: [...queryKeys.savedGames, userId],
    queryFn: () => getSavedGames(userId),
    enabled: isOpen,
    refetchOnMount: 'always',
  });
  const { data: teamsForUsage, isSuccess: teamsUsageLoaded, isError: teamsUsageFailed } = useQuery({
    queryKey: [...queryKeys.teams, userId, 'withArchived'],
    queryFn: async () => (await getDataStore(userId)).getTeams(true),
    enabled: isOpen,
    refetchOnMount: 'always',
  });
  const seriesUsage = useMemo<SeriesUsage>(() => {
    const usage: SeriesUsage = {};
    const bump = (id: string | undefined, field: 'games' | 'teams') => {
      if (!id) return;
      usage[id] = usage[id] ?? { games: 0, teams: 0 };
      usage[id][field] += 1;
    };
    for (const game of Object.values(savedGamesForUsage ?? {})) bump(game?.tournamentSeriesId, 'games');
    for (const team of teamsForUsage ?? []) bump(team.boundTournamentSeriesId, 'teams');
    return usage;
  }, [savedGamesForUsage, teamsForUsage]);

  // Form state
  const modalTitleId = useId();
  const [name, setName] = useState('');
  const [location, setLocation] = useState('');
  // The venue's address and pin (#30): picked once here, copied to each new game.
  const [locationAddress, setLocationAddress] = useState<string | undefined>(undefined);
  const [locationLat, setLocationLat] = useState<number | undefined>(undefined);
  const [locationLng, setLocationLng] = useState<number | undefined>(undefined);
  /**
   * "Päivitetäänkö myös N tulevan pelin paikka?" - open while the coach decides
   * whether a changed venue carries over to the upcoming games still at the old
   * one. Holds the tournament to save once they answer.
   */
  const [venuePrompt, setVenuePrompt] = useState<{
    record: Tournament;
    gameIds: string[];
    oldVenue: GameVenue;
    venue: GameVenue;
  } | null>(null);
  const [isCheckingGames, setIsCheckingGames] = useState(false);
  useEscapeToClose(isOpen, onClose, !reportOpen && !venuePrompt);
  const knownVenues = useKnownVenues(savedGamesForUsage);
  const { findGames, applyVenue } = useCompetitionVenueUpdate();
  const [ageGroup, setAgeGroup] = useState('');
  const [level, setLevel] = useState('');
  const [series, setSeries] = useState<TournamentSeries[]>([]);
  // Every opponent name used anywhere - only to offer a spelling already in use.
  const opponentSuggestions = useOpponentSuggestions();
  const [periodCount, setPeriodCount] = useState<number | undefined>(undefined);
  const [periodDuration, setPeriodDuration] = useState<number | undefined>(undefined);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [notes, setNotes] = useState('');
  const [awardedPlayerId, setAwardedPlayerId] = useState<string | undefined>(undefined);
  const [archived, setArchived] = useState(false);
  const [gameType, setGameType] = useState<GameType>('soccer');
  const [gender, setGender] = useState<Gender | undefined>(undefined);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Compute club season from start date using configured season boundaries
  const calculatedClubSeason = useMemo(() => {
    if (!startDate) return null;
    const result = getClubSeasonForDate(
      startDate,
      settings?.clubSeasonStartDate || DEFAULT_CLUB_SEASON_START_DATE,
      settings?.clubSeasonEndDate || DEFAULT_CLUB_SEASON_END_DATE
    );
    return result !== 'off-season' ? result : null;
  }, [startDate, settings?.clubSeasonStartDate, settings?.clubSeasonEndDate]);

  // Initialize form when tournament changes or modal opens
  React.useLayoutEffect(() => {
    if (isOpen) {
      if (mode === 'create') {
        // Reset form for create mode
        setName('');
        setLocation('');
        setLocationAddress(undefined);
        setLocationLat(undefined);
        setLocationLng(undefined);
        setVenuePrompt(null);
        setAgeGroup('');
        setLevel('');
        setSeries([]);
        setPeriodCount(undefined);
        setPeriodDuration(undefined);
        setStartDate('');
        setEndDate('');
        setNotes('');
        setAwardedPlayerId(undefined);
        setArchived(false);
        setGameType('soccer');
        setGender(undefined);
        setErrorMessage(null);
      } else if (tournament) {
        // Load existing tournament data for edit mode
        setName(tournament.name || '');
        setLocation(tournament.location || '');
        setLocationAddress(tournament.locationAddress);
        setLocationLat(tournament.locationLat);
        setLocationLng(tournament.locationLng);
        setVenuePrompt(null);
        setAgeGroup(tournament.ageGroup || '');
        setLevel(tournament.level || '');
        // Migrate legacy level to series if needed
        // This is a one-way migration: once saved, legacy level field is cleared
        // and series becomes the source of truth. Data is preserved, not lost.
        if (tournament.series && tournament.series.length > 0) {
          setSeries(tournament.series);
        } else if (tournament.level) {
          // Auto-migrate legacy level to series for UI display
          logger.info('Migrating legacy tournament level to series format', {
            tournamentId: tournament.id,
            tournamentName: tournament.name,
            legacyLevel: tournament.level,
          });
          setSeries([{
            id: `series_${tournament.id}_${tournament.level.toLowerCase().replace(/\s+/g, '-')}`,
            level: tournament.level,
          }]);
        } else {
          setSeries([]);
        }
        setPeriodCount(tournament.periodCount);
        setPeriodDuration(tournament.periodDuration);
        setStartDate(tournament.startDate || '');
        setEndDate(tournament.endDate || '');
        setNotes(tournament.notes || '');
        setAwardedPlayerId(tournament.awardedPlayerId);
        setArchived(tournament.archived || false);
        setGameType(tournament.gameType || 'soccer');
        setGender(tournament.gender);
        setErrorMessage(null);
      }
    }
  }, [mode, tournament, isOpen]);

  const handleSave = () => {
    if (!name.trim()) return;

    // Sanitize period values
    const sanitizedPeriodCount = periodCount === 1 || periodCount === 2 ? periodCount : undefined;
    const sanitizedPeriodDuration = periodDuration && periodDuration > 0 ? periodDuration : undefined;

    if (mode === 'create') {
      // Create new tournament
      if (!addTournamentMutation) return;

      // Level/series are both optional - valid scenarios:
      // - No level, no series: casual/friendly tournament
      // - Level only: single-level tournament (legacy or simple)
      // - Series only: multi-level tournament (new format)
      const newTournament: Partial<Tournament> & { name: string } = {
        name: name.trim(),
        location: location.trim() || undefined,
        locationAddress: locationAddress?.trim() || undefined,
        locationLat,
        locationLng,
        ageGroup: ageGroup || undefined,
        // Clear legacy level field when series is present (series is now source of truth)
        level: series.length > 0 ? undefined : (level || undefined),
        series: series.length > 0 ? series : undefined,
        periodCount: sanitizedPeriodCount,
        periodDuration: sanitizedPeriodDuration,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        notes: notes.trim() || undefined,
        awardedPlayerId: awardedPlayerId || undefined,
        archived,
        gameType,
        gender,
      };

      addTournamentMutation.mutate(newTournament, {
        onSuccess: (result) => {
          if (result) {
            onClose();
          } else {
            setErrorMessage(
              t('tournamentDetailsModal.errors.duplicateName', 'A tournament with this name already exists. Please choose a different name.')
            );
          }
        },
        onError: () => {
          setErrorMessage(t('tournamentDetailsModal.errors.createFailed', 'Failed to create tournament. Please try again.'));
        }
      });
    } else {
      // Update existing tournament
      if (!tournament || !updateTournamentMutation) return;

      // Log when legacy level is being migrated to series format on save
      if (tournament.level && series.length > 0) {
        logger.info('Completing legacy level migration on save', {
          tournamentId: tournament.id,
          tournamentName: tournament.name,
          legacyLevel: tournament.level,
          newSeriesCount: series.length,
          seriesLevels: series.map(s => s.level),
        });
      }

      const updatedTournament: Tournament = {
        ...tournament,
        name: name.trim(),
        location: location.trim() || undefined,
        locationAddress: locationAddress?.trim() || undefined,
        locationLat,
        locationLng,
        ageGroup: ageGroup || undefined,
        // Clear legacy level field when series is present (series is now source of truth)
        // This is intentional one-way migration - data is preserved in series array
        level: series.length > 0 ? undefined : (level || undefined),
        series: series.length > 0 ? series : undefined,
        periodCount: sanitizedPeriodCount,
        periodDuration: sanitizedPeriodDuration,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        notes: notes.trim() || undefined,
        awardedPlayerId: awardedPlayerId || undefined,
        archived,
        gameType,
        gender,
      };

      // A CHANGED venue may carry over to the upcoming games still at the old
      // one (#30) - ask first. Past games and hand-picked venues never move.
      const oldVenue = venueFromCompetition(tournament);
      const nextVenue = venueFromCompetition(updatedTournament);
      if (sameVenue(oldVenue, nextVenue)) {
        saveUpdate(updatedTournament, null);
        return;
      }
      setIsCheckingGames(true);
      findGames('tournament', tournament.id, oldVenue)
        .then((gameIds) => {
          if (gameIds.length > 0) {
            setVenuePrompt({ record: updatedTournament, gameIds, oldVenue, venue: nextVenue });
          } else {
            saveUpdate(updatedTournament, null);
          }
        })
        .catch((error) => {
          // Not knowing which games to offer must not block saving the
          // tournament itself: save it and leave the games as they are.
          logger.warn('Could not read games for the venue carry-over', { error });
          saveUpdate(updatedTournament, null);
        })
        .finally(() => setIsCheckingGames(false));
    }
  };

  /**
   * Save the edited tournament, then - only once it is saved - carry its new
   * venue over to `carry.gameIds` when the coach said yes.
   */
  const saveUpdate = (record: Tournament, carry: { gameIds: string[]; oldVenue: GameVenue; venue: GameVenue } | null) => {
    if (!updateTournamentMutation) {
      logger.warn('No update mutation - tournament not saved');
      return;
    }
    updateTournamentMutation.mutate(record, {
      onSuccess: async (result) => {
        if (!result) {
          setErrorMessage(
            t('tournamentDetailsModal.errors.duplicateName', 'A tournament with this name already exists. Please choose a different name.')
          );
          return;
        }
        if (carry) {
          try {
            await applyVenue({ kind: 'tournament', competitionId: record.id, gameIds: carry.gameIds }, carry.oldVenue, carry.venue);
          } catch (error) {
            logger.error('Carrying the tournament venue over to its games failed', { error });
            // The sheet stays open so the coach sees it; the record itself
            // is already saved.
            setErrorMessage(t('competitionVenue.gamesUpdateFailed', 'The venue was saved, but the upcoming games could not be updated.'));
            return;
          }
        }
        onClose();
      },
      onError: () => {
        setErrorMessage(t('tournamentDetailsModal.errors.updateFailed', 'Failed to update tournament. Please try again.'));
      }
    });
  };

  const answerVenuePrompt = (carryOver: boolean) => {
    const prompt = venuePrompt;
    setVenuePrompt(null);
    if (!prompt) return;
    saveUpdate(prompt.record, carryOver ? { gameIds: prompt.gameIds, oldVenue: prompt.oldVenue, venue: prompt.venue } : null);
  };

  const handleCancel = () => {
    onClose();
  };

  // Cancel THIS nested dialog on hardware back instead of falling through to the
  // parent manager. A PREEMPTIVE sub-guard so back#1 cancels the dialog and
  // back#2 still reaches the manager's sentinel - no fragile re-arm-after-a-back
  // (which fails on Android WebViews and would exit the app on back#2).
  useHardwareBackSubLevel(isOpen && !reportOpen, handleCancel);
  // The venue question sits above the sheet, so back answers IT, not the
  // sheet - the same as "Ei" and Escape: the tournament (already confirmed
  // with Save) is saved and no game is touched.
  useHardwareBackSubLevel(isOpen && !!venuePrompt, () => answerVenuePrompt(false));

  if (!isOpen) {
    return null;
  }

  const isPending = mode === 'create' ? addTournamentMutation?.isPending : updateTournamentMutation?.isPending;

  return (
    <div className={`${MODAL_BACKDROP} ${Z_LAYER.modalNested}`} role="dialog" aria-modal="true" aria-labelledby={modalTitleId}>
      <div className={`${modalContainerStyle} h-full w-full relative`}>

        {/* Chrome slimming: X-header (Cancel) + sticky Save. */}
        <CollapsibleModalHeader
          titleId={modalTitleId}
          title={mode === 'create'
                ? t('tournamentDetailsModal.createTitle', 'Create Tournament')
                : tournament?.name || t('tournamentDetailsModal.editTitle', 'Edit Tournament')}
          onClose={handleCancel}
          closeLabel={t('common.cancel', 'Cancel')}
        />

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto min-h-0 px-4 pt-3 pb-6">
          {mode === 'edit' && onOpenReport && (
            <button
              type="button"
              onClick={onOpenReport}
              data-testid="competition-details-report"
              className={`${secondaryButtonStyle} w-full mb-3`}
            >
              <HiOutlineDocumentText className="w-5 h-5" aria-hidden="true" />
              {t('competitionReport.tournamentTitle', 'Tournament summary')}
            </button>
          )}
          <div className={cardStyle}>
            <div className="space-y-5">
              {/* No "season dates not configured" warning: the club season always
                  resolves (stored dates, else DEFAULT_CLUB_SEASON_START_DATE - both
                  datastores fill the default in), so a competition form can never
                  be missing one. */}

              {/* Error Message */}
              {errorMessage && (
                <div className={`${errorBoxStyle} font-ui text-sm text-ink`} role="alert">
                  {errorMessage}
                </div>
              )}

              {/* Name */}
              <div>
                <label className={labelStyle}>
                  {t('tournamentDetailsModal.nameLabel', 'Tournament Name')} *
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    // Clear error when user starts typing
                    if (errorMessage) setErrorMessage(null);
                  }}
                  placeholder={t('tournamentDetailsModal.namePlaceholder', 'Enter tournament name')}
                  className={`${inputBaseStyle} ${errorMessage ? inputErrorStyle : ''}`}
                  required
                />
              </div>

              {/* Venue (#30): the same two fields as a game's - the name from
                  your own venues, the street address from the map - so the
                  address and pin are picked once and every new game in this
                  tournament starts with them. No heading over the two
                  labelled fields (see VenueInput). */}
              <div>
                <VenueInput
                  id="tournamentLocationInput"
                  value={location}
                  hasCoordinates={locationLat !== undefined}
                  latitude={locationLat}
                  longitude={locationLng}
                  address={locationAddress}
                  knownVenues={knownVenues}
                  onChange={(venue) => {
                    setLocation(venue.name);
                    setLocationAddress(venue.address);
                    setLocationLat(venue.latitude);
                    setLocationLng(venue.longitude);
                  }}
                  className={inputBaseStyle}
                />
              </div>

              {/* Age Group */}
              <div>
                <label className={labelStyle}>
                  {t('tournamentDetailsModal.ageGroupLabel', 'Age Group')}
                </label>
                <select
                  value={ageGroup}
                  onChange={(e) => setAgeGroup(e.target.value)}
                  className={selectStyle}
                >
                  <option value="">{t('common.selectAgeGroup', 'Select Age Group')}</option>
                  {AGE_GROUPS.map(group => (
                    <option key={group} value={group}>{ageGroupLabel(group, gender)}</option>
                  ))}
                </select>
              </div>

              {/* Sport Type (Soccer/Futsal) */}
              <div>
                <label className={labelStyle}>
                  {t('common.gameTypeLabel', 'Sport Type')}
                </label>
                <div className={segmentTrackStyle}>
                  <button
                    type="button"
                    onClick={() => setGameType('soccer')}
                    aria-pressed={gameType === 'soccer'}
                    className={gameType === 'soccer' ? segmentSelectedStyle : segmentStyle}
                  >
                    {t('common.gameTypeSoccer', 'Soccer')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setGameType('futsal')}
                    aria-pressed={gameType === 'futsal'}
                    className={gameType === 'futsal' ? segmentSelectedStyle : segmentStyle}
                  >
                    {t('common.gameTypeFutsal', 'Futsal')}
                  </button>
                </div>
              </div>

              {/* Gender (Boys/Girls) */}
              <div>
                <label className={labelStyle}>
                  {t('common.genderLabel', 'Gender')}
                </label>
                <div className={segmentTrackStyle}>
                  <button
                    type="button"
                    onClick={() => setGender(undefined)}
                    aria-pressed={gender === undefined}
                    className={gender === undefined ? segmentSelectedStyle : segmentStyle}
                  >
                    {t('common.genderNotSet', 'Not Set')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setGender('boys')}
                    aria-pressed={gender === 'boys'}
                    className={gender === 'boys' ? segmentSelectedStyle : segmentStyle}
                  >
                    {t('common.genderBoys', 'Boys')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setGender('girls')}
                    aria-pressed={gender === 'girls'}
                    className={gender === 'girls' ? segmentSelectedStyle : segmentStyle}
                  >
                    {t('common.genderGirls', 'Girls')}
                  </button>
                </div>
              </div>

              {/* Tournament Series */}
              <TournamentSeriesManager
                series={series}
                onSeriesChange={setSeries}
                seriesUsage={seriesUsage}
                usageReady={gamesUsageLoaded && teamsUsageLoaded}
              />
              {(gamesUsageFailed || teamsUsageFailed) && (
                // Removal stays off (fail closed); say why rather than leave dead buttons.
                <p className="font-ui text-[13px] text-ink-3 -mt-2" data-testid="series-usage-failed">
                  {t('errors.failedToLoadData', 'Failed to load data. Some features may not be available.')}
                </p>
              )}

              {/* The teams in each level (taso), as a league lists its teams:
                  offered as a dropdown when a game is created for that level.
                  Per level because each level has its own teams; a tournament
                  without levels has no list (owner, 2026-12-07). Optional -
                  free text on the game form never goes away. */}
              {series.map((s) => {
                const levelName = t(`common.level${s.level}` as TranslationKey, s.level);
                return (
                  <div key={s.id} data-testid={`series-opponents-${s.id}`}>
                    <label className={labelStyle}>
                      {t('opponentList.levelSectionTitle', 'Teams in {{level}}', { level: levelName })}
                    </label>
                    <OpponentListEditor
                      value={s.opponents ?? []}
                      onChange={(next) =>
                        setSeries((prev) => prev.map((item) => (item.id === s.id ? { ...item, opponents: next } : item)))
                      }
                      suggestions={opponentSuggestions}
                      hint={t('opponentList.levelSectionHint', 'List the teams in this level and you can pick the opponent from a list when creating a game for it. Optional.')}
                    />
                  </div>
                );
              })}

              {/* Start Date and End Date */}
              {/* Side by side only from 400px: below that a half-width date field clips its own date. */}
              <div className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-3">
                <div>
                  <label className={labelStyle}>
                    {t('tournamentDetailsModal.startDateLabel', 'Start Date')}
                  </label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className={inputBaseStyle}
                  />
                </div>
                <div>
                  <label className={labelStyle}>
                    {t('tournamentDetailsModal.endDateLabel', 'End Date')}
                  </label>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className={inputBaseStyle}
                  />
                </div>
              </div>

              {/* Club Season (auto-calculated) */}
              {calculatedClubSeason && (
                <div className={`${infoBoxStyle} p-3.5! font-ui`}>
                  <div className="flex items-center gap-2">
                    <span className="text-sm text-ink-2">
                      {t('tournamentDetailsModal.clubSeasonLabel', 'Season')}:
                    </span>
                    <span className="text-[15px] font-semibold text-ink">{calculatedClubSeason}</span>
                  </div>
                  <p className="mt-1 text-[13px] leading-snug text-ink-3">
                    {t('tournamentDetailsModal.clubSeasonHint', 'Auto-calculated from start date. Usually your club\'s operating season.')}
                  </p>
                </div>
              )}

              {/* Period Count and Duration */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={labelStyle}>
                    {t('tournamentDetailsModal.periodCountLabel', 'Periods')}
                  </label>
                  <NumericInput
                    allowEmpty
                    min={1}
                    max={2}
                    value={periodCount}
                    onValueChange={setPeriodCount}
                    placeholder={t('tournamentDetailsModal.periodCountPlaceholder', 'e.g., 2')}
                    className={inputBaseStyle}
                  />
                </div>
                <div>
                  <label className={labelStyle}>
                    {t('tournamentDetailsModal.periodDurationLabel', 'Minutes')}
                  </label>
                  <NumericInput
                    allowEmpty
                    min={1}
                    max={999}
                    value={periodDuration}
                    onValueChange={setPeriodDuration}
                    placeholder={t('tournamentDetailsModal.periodDurationPlaceholder', 'e.g., 20')}
                    className={inputBaseStyle}
                  />
                </div>
              </div>

              {/* Player of Tournament Award */}
              <div>
                <label className={labelStyle}>
                  {t('tournamentDetailsModal.awardedPlayerLabel', 'Player of Tournament')}
                </label>
                <select
                  value={awardedPlayerId || ''}
                  onChange={(e) => setAwardedPlayerId(e.target.value || undefined)}
                  className={selectStyle}
                  aria-label={t('tournaments.selectAwardWinner', 'Select Player of Tournament')}
                >
                  <option value="">{t('tournaments.selectAwardWinner', 'Select Player of Tournament')}</option>
                  {masterRoster.map(player => (
                    <option key={player.id} value={player.id}>{player.name}</option>
                  ))}
                </select>
              </div>

              {/* Notes */}
              <div>
                <label className={labelStyle}>
                  {t('tournamentDetailsModal.notesLabel', 'Notes')}
                </label>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={t('tournamentDetailsModal.notesPlaceholder', 'Enter any notes')}
                  rows={3}
                  className={textareaStyle}
                />
              </div>

              {/* Archived */}
              <ModalSwitch checked={archived} onToggle={() => setArchived(v => !v)}>
                {t('tournamentDetailsModal.archivedLabel', 'Archived')}
              </ModalSwitch>
            </div>
          </div>
        </div>

        {/* Footer */}
        <ModalStickyPrimary onClick={handleSave} disabled={!name.trim() || isPending || isCheckingGames}>
          {isPending
            ? t('common.saving', 'Saving...')
            : mode === 'create'
            ? t('common.create', 'Create')
            : t('common.save', 'Save')}
        </ModalStickyPrimary>
      </div>

      <ConfirmationModal
        isOpen={!!venuePrompt}
        title={t('competitionVenue.updateGamesTitle', 'Update upcoming games?')}
        message={t('competitionVenue.updateGamesMessage', {
          count: venuePrompt?.gameIds.length ?? 0,
          defaultValue: 'Update the venue of {{count}} upcoming games too?',
        })}
        confirmLabel={t('common.yes', 'Yes')}
        cancelLabel={t('common.no', 'No')}
        onConfirm={() => answerVenuePrompt(true)}
        onCancel={() => answerVenuePrompt(false)}
      />
    </div>
  );
};

export default TournamentDetailsModal;
