'use client';

import React, { useState, useMemo, useId } from 'react';
import { CollapsibleModalHeader, ModalStickyPrimary, ModalSwitch, modalContainerStyle, cardStyle, labelStyle, inputBaseStyle, selectStyle, textareaStyle, inputErrorStyle, fieldHintStyle, segmentTrackStyle, segmentStyle, segmentSelectedStyle, inlineSelectStyle, errorBoxStyle, infoBoxStyle } from '@/styles/modalStyles';
import { useHardwareBackSubLevel } from '@/hooks/useModalHardwareBack';
import { useTranslation } from 'react-i18next';
import { Season, GameType, Gender } from '@/types';
import { UseMutationResult, useQuery } from '@tanstack/react-query';
import { queryKeys } from '@/config/queryKeys';
import { getAppSettings, DEFAULT_CLUB_SEASON_START_DATE, DEFAULT_CLUB_SEASON_END_DATE } from '@/utils/appSettings';
import { useDataStore } from '@/hooks/useDataStore';
import { AGE_GROUPS } from '@/config/gameOptions';
import { ageGroupLabel } from '@/utils/ageGroupLabel';
import OpponentListEditor from '@/components/OpponentListEditor';
import { useOpponentSuggestions } from '@/hooks/useOpponentSuggestions';
import {
  FINNISH_YOUTH_LEAGUES,
  CUSTOM_LEAGUE_ID,
  LEAGUE_AREA_FILTERS,
  LEAGUE_LEVEL_FILTERS,
  getLeagueById,
  type LeagueAreaFilter,
  type LeagueLevelFilter,
} from '@/config/leagues';
import { getClubSeasonForDate } from '@/utils/clubSeason';
import { HiOutlineDocumentText } from 'react-icons/hi2';
import { MODAL_BACKDROP, Z_LAYER, secondaryButtonStyle } from '@/styles/modalStyles';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import VenueInput from '@/components/VenueInput';
import ConfirmationModal from '@/components/ConfirmationModal';
import { useKnownVenues } from '@/hooks/useKnownVenues';
import { useCompetitionVenueUpdate } from '@/hooks/useCompetitionVenueUpdate';
import { sameVenue, venueFromCompetition, type GameVenue } from '@/utils/competitionVenue';
import logger from '@/utils/logger';
import NumericInput from '@/components/NumericInput';

interface SeasonDetailsModalProps {
  isOpen: boolean;
  onClose: () => void;
  mode: 'create' | 'edit';
  season?: Season | null;
  addSeasonMutation?: UseMutationResult<Season | null, Error, Partial<Season> & { name: string }, unknown>;
  updateSeasonMutation?: UseMutationResult<Season | null, Error, Season, unknown>;
  /** Opens this competition's report (offered once it has a played game). */
  onOpenReport?: () => void;
  /** The report is open above this sheet: Escape and back belong to it. */
  reportOpen?: boolean;
}

const SeasonDetailsModal: React.FC<SeasonDetailsModalProps> = ({
  isOpen,
  onClose,
  mode,
  season,
  addSeasonMutation,
  updateSeasonMutation,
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
   * one. Holds the league to save once they answer.
   */
  const [venuePrompt, setVenuePrompt] = useState<{
    record: Season;
    gameIds: string[];
    oldVenue: GameVenue;
    venue: GameVenue;
  } | null>(null);
  const [isCheckingGames, setIsCheckingGames] = useState(false);
  useEscapeToClose(isOpen, onClose, !reportOpen && !venuePrompt);
  const knownVenues = useKnownVenues(null);
  const { findGames, applyVenue } = useCompetitionVenueUpdate();
  const [ageGroup, setAgeGroup] = useState('');
  const [periodCount, setPeriodCount] = useState<number | undefined>(undefined);
  const [periodDuration, setPeriodDuration] = useState<number | undefined>(undefined);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [notes, setNotes] = useState('');
  const [archived, setArchived] = useState(false);
  const [leagueId, setLeagueId] = useState('');
  const [customLeagueName, setCustomLeagueName] = useState('');
  const [gameType, setGameType] = useState<GameType>('soccer');
  const [gender, setGender] = useState<Gender | undefined>(undefined);
  // The teams this league is played against. String labels, not entities -
  // see utils/opponentNames.ts for why that distinction is load-bearing.
  const [opponents, setOpponents] = useState<string[]>([]);
  // Spelling only - the authoritative list is this competition's own.
  const opponentSuggestions = useOpponentSuggestions();
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // League filter state
  const [areaFilter, setAreaFilter] = useState<LeagueAreaFilter>('all');
  const [levelFilter, setLevelFilter] = useState<LeagueLevelFilter>('all');

  // Filtered leagues based on area and level selection
  const filteredLeagues = useMemo(() => {
    return FINNISH_YOUTH_LEAGUES.filter(league => {
      // Always include custom option
      if (league.isCustom) return true;
      // Filter by level
      if (levelFilter !== 'all' && league.level !== levelFilter) return false;
      // Filter by area - only applies to regional/local leagues with an area
      // National/Other leagues have no area property and pass all area filters
      if (areaFilter !== 'all' && league.area) {
        return league.area === areaFilter;
      }
      return true;
    });
  }, [areaFilter, levelFilter]);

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

  // Initialize form when season changes or modal opens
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
        setOpponents([]);
        setAgeGroup('');
        setPeriodCount(undefined);
        setPeriodDuration(undefined);
        setStartDate('');
        setEndDate('');
        setNotes('');
        setArchived(false);
        setLeagueId('');
        setCustomLeagueName('');
        setGameType('soccer');
        setGender(undefined);
        setErrorMessage(null);
        setAreaFilter('all');
        setLevelFilter('all');
      } else if (season) {
        // Load existing season data for edit mode
        setName(season.name || '');
        setLocation(season.location || '');
        setLocationAddress(season.locationAddress);
        setLocationLat(season.locationLat);
        setLocationLng(season.locationLng);
        setVenuePrompt(null);
        setOpponents(season.opponents ?? []);
        setAgeGroup(season.ageGroup || '');
        setPeriodCount(season.periodCount);
        setPeriodDuration(season.periodDuration);
        setStartDate(season.startDate || '');
        setEndDate(season.endDate || '');
        setNotes(season.notes || '');
        setArchived(season.archived || false);
        setLeagueId(season.leagueId || '');
        setCustomLeagueName(season.customLeagueName || '');
        setGameType(season.gameType || 'soccer');
        setGender(season.gender);
        setErrorMessage(null);
        // Auto-set filters to match the existing league for easier editing context.
        // Falls back to 'all' for custom/other leagues without area/level metadata.
        const existingLeague = season.leagueId ? getLeagueById(season.leagueId) : undefined;
        setAreaFilter(existingLeague?.area || 'all');
        setLevelFilter(existingLeague?.level || 'all');
      }
    }
  }, [mode, season, isOpen]);

  const handleSave = () => {
    if (!name.trim()) return;

    // Validate custom league name if "Muu" is selected
    const trimmedCustomLeague = customLeagueName.trim();
    if (leagueId === CUSTOM_LEAGUE_ID) {
      if (trimmedCustomLeague.length === 0) {
        setErrorMessage(t('seasonDetailsModal.errors.customLeagueRequired', 'Please enter the other league name or pick a different league.'));
        return;
      }
      if (trimmedCustomLeague.length < 2) {
        setErrorMessage(t('seasonDetailsModal.errors.customLeagueTooShort', 'The league name must be at least 2 characters.'));
        return;
      }
    }

    // Sanitize period values
    const sanitizedPeriodCount = periodCount === 1 || periodCount === 2 ? periodCount : undefined;
    const sanitizedPeriodDuration = periodDuration && periodDuration > 0 ? periodDuration : undefined;

    if (mode === 'create') {
      // Create new season
      if (!addSeasonMutation) return;

      const newSeason: Partial<Season> & { name: string } = {
        name: name.trim(),
        location: location.trim() || undefined,
        locationAddress: locationAddress?.trim() || undefined,
        locationLat,
        locationLng,
        ageGroup: ageGroup || undefined,
        periodCount: sanitizedPeriodCount,
        periodDuration: sanitizedPeriodDuration,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        notes: notes.trim() || undefined,
        archived,
        leagueId: leagueId || undefined,
        customLeagueName: leagueId === CUSTOM_LEAGUE_ID ? trimmedCustomLeague || undefined : undefined,
        gameType,
        gender,
        opponents,
      };

      addSeasonMutation.mutate(newSeason, {
        onSuccess: (result) => {
          if (result) {
            onClose();
          } else {
            setErrorMessage(
              t('seasonDetailsModal.errors.duplicateName', 'A league with this name already exists. Please choose a different name.')
            );
          }
        },
        onError: () => {
          setErrorMessage(t('seasonDetailsModal.errors.createFailed', 'Failed to create league. Please try again.'));
        }
      });
    } else {
      // Update existing season
      if (!season || !updateSeasonMutation) return;

      const updatedSeason: Season = {
        ...season,
        name: name.trim(),
        location: location.trim() || undefined,
        locationAddress: locationAddress?.trim() || undefined,
        locationLat,
        locationLng,
        ageGroup: ageGroup || undefined,
        periodCount: sanitizedPeriodCount,
        periodDuration: sanitizedPeriodDuration,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        notes: notes.trim() || undefined,
        archived,
        leagueId: leagueId || undefined,
        customLeagueName: leagueId === CUSTOM_LEAGUE_ID ? trimmedCustomLeague || undefined : undefined,
        gameType,
        gender,
        opponents,
      };

      // A CHANGED venue may carry over to the upcoming games still at the old
      // one (#30) - ask first. Past games and hand-picked venues never move.
      const oldVenue = venueFromCompetition(season);
      const nextVenue = venueFromCompetition(updatedSeason);
      if (sameVenue(oldVenue, nextVenue)) {
        saveUpdate(updatedSeason, null);
        return;
      }
      setIsCheckingGames(true);
      findGames('season', season.id, oldVenue)
        .then((gameIds) => {
          if (gameIds.length > 0) {
            setVenuePrompt({ record: updatedSeason, gameIds, oldVenue, venue: nextVenue });
          } else {
            saveUpdate(updatedSeason, null);
          }
        })
        .catch((error) => {
          // Not knowing which games to offer must not block saving the league
          // itself: save it and leave the games as they are.
          logger.warn('[SeasonDetailsModal] Could not read games for the venue carry-over', { error });
          saveUpdate(updatedSeason, null);
        })
        .finally(() => setIsCheckingGames(false));
    }
  };

  /**
   * Save the edited league, then - only once it is saved - carry its new venue
   * over to `carry.gameIds` when the coach said yes.
   */
  const saveUpdate = (record: Season, carry: { gameIds: string[]; oldVenue: GameVenue; venue: GameVenue } | null) => {
    if (!updateSeasonMutation) {
      logger.warn('[SeasonDetailsModal] No update mutation - season not saved');
      return;
    }
    updateSeasonMutation.mutate(record, {
      onSuccess: async (result) => {
        if (!result) {
          setErrorMessage(
            t('seasonDetailsModal.errors.duplicateName', 'A league with this name already exists. Please choose a different name.')
          );
          return;
        }
        if (carry) {
          try {
            await applyVenue({ kind: 'season', competitionId: record.id, gameIds: carry.gameIds }, carry.oldVenue, carry.venue);
          } catch (error) {
            logger.error('[SeasonDetailsModal] Carrying the league venue over to its games failed', { error });
            // The sheet stays open so the coach sees it; the record itself
            // is already saved.
            setErrorMessage(t('competitionVenue.gamesUpdateFailed', 'The venue was saved, but the upcoming games could not be updated.'));
            return;
          }
        }
        onClose();
      },
      onError: () => {
        setErrorMessage(t('seasonDetailsModal.errors.updateFailed', 'Failed to update league. Please try again.'));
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
  // parent manager (which would discard the in-progress edit). A PREEMPTIVE
  // sub-guard (not useModalHardwareBack) so back#1 cancels the dialog and back#2
  // still reaches the manager's sentinel - no fragile re-arm-after-a-back, which
  // fails on Android WebViews and would exit the app on back#2.
  useHardwareBackSubLevel(isOpen && !reportOpen, handleCancel);
  // The venue question sits above the sheet, so back answers IT, not the
  // sheet - the same as "Ei" and Escape: the league (already confirmed with
  // Save) is saved and no game is touched.
  useHardwareBackSubLevel(isOpen && !!venuePrompt, () => answerVenuePrompt(false));

  if (!isOpen) {
    return null;
  }

  const isPending = mode === 'create' ? addSeasonMutation?.isPending : updateSeasonMutation?.isPending;

  return (
    <div className={`${MODAL_BACKDROP} ${Z_LAYER.modalNested}`} role="dialog" aria-modal="true" aria-labelledby={modalTitleId}>
      <div className={`${modalContainerStyle} h-full w-full relative`}>

        {/* Chrome slimming: X-header (Cancel) + sticky Save. */}
        <CollapsibleModalHeader
          titleId={modalTitleId}
          title={mode === 'create'
                ? t('seasonDetailsModal.createTitle', 'Create League')
                : season?.name || t('seasonDetailsModal.editTitle', 'Edit League')}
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
              {t('competitionReport.seasonTitle', 'League summary')}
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
                  {t('seasonDetailsModal.nameLabel', 'Name')} *
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    // Clear error when user starts typing
                    if (errorMessage) setErrorMessage(null);
                  }}
                  placeholder={t('seasonDetailsModal.namePlaceholder', 'Enter a name')}
                  className={`${inputBaseStyle} ${errorMessage ? inputErrorStyle : ''}`}
                  required
                />
              </div>

              {/* Venue (#30): the same two fields as a game's - the name from
                  your own venues, the street address from the map - so the
                  address and pin are picked once and every new game in this
                  league starts with them. No heading over the two labelled
                  fields (see VenueInput). */}
              <div>
                <VenueInput
                  id="seasonLocationInput"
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

              {/* The teams in this league. Listed once here, then offered as a
                  dropdown when creating a game - which is what stops "IPS" and
                  "Ips" becoming two different opponents to every aggregation.
                  Optional: free text on the game form never goes away. */}
              <div>
                <label className={labelStyle}>
                  {t('opponentList.sectionTitle', 'Teams in this league')}
                </label>
                <OpponentListEditor
                  value={opponents}
                  onChange={setOpponents}
                  suggestions={opponentSuggestions}
                  hint={t('opponentList.sectionHint', 'List the teams in this league and you can pick the opponent from a list when creating a game. Optional.')}
                />
              </div>

              {/* Age Group */}
              <div>
                <label htmlFor="season-age-group" className={labelStyle}>
                  {t('seasonDetailsModal.ageGroupLabel', 'Age Group')}
                </label>
                <select
                  id="season-age-group"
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

              {/* League Selection */}
              <div>
                <label htmlFor="season-league" className={labelStyle}>
                  {t('seasonDetailsModal.leagueLabel', 'Official league')}
                </label>

                {/* League Filters */}
                <div className="flex gap-2 mb-2">
                  <div className="flex-1">
                    <label htmlFor="league-level-filter" className="sr-only">
                      {t('leagues.filterByLevel', 'Filter by level')}
                    </label>
                    <select
                      id="league-level-filter"
                      value={levelFilter}
                      onChange={(e) => {
                        setLevelFilter(e.target.value as LeagueLevelFilter);
                        // Clear league selection when changing filters
                        setLeagueId('');
                        setCustomLeagueName('');
                      }}
                      className={`${inlineSelectStyle} w-full!`}
                    >
                      {LEAGUE_LEVEL_FILTERS.map(level => (
                        <option key={level.id} value={level.id}>
                          {t(level.labelKey, level.id === 'all' ? 'All Levels' : level.id)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex-1">
                    <label htmlFor="league-area-filter" className="sr-only">
                      {t('leagues.filterByArea', 'Filter by area')}
                    </label>
                    <select
                      id="league-area-filter"
                      value={areaFilter}
                      onChange={(e) => {
                        setAreaFilter(e.target.value as LeagueAreaFilter);
                        // Clear league selection when changing filters
                        setLeagueId('');
                        setCustomLeagueName('');
                      }}
                      className={`${inlineSelectStyle} w-full!`}
                    >
                      {LEAGUE_AREA_FILTERS.map(area => (
                        <option key={area.id} value={area.id}>
                          {t(area.labelKey, area.id === 'all' ? 'All Areas' : area.id)}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* League Dropdown */}
                <select
                  id="season-league"
                  value={leagueId}
                  onChange={(e) => {
                    setLeagueId(e.target.value);
                    // Clear custom name when selecting a non-custom league
                    if (e.target.value !== CUSTOM_LEAGUE_ID) setCustomLeagueName('');
                  }}
                  className={selectStyle}
                >
                  <option value="">{t('seasonDetailsModal.selectLeague', 'Select official league')}</option>
                  {filteredLeagues.map(league => (
                    <option key={league.id} value={league.id}>{league.name}</option>
                  ))}
                </select>

                {/* Show count when filters active */}
                {(areaFilter !== 'all' || levelFilter !== 'all') && (
                  <p className={fieldHintStyle}>
                    {t('leagues.showingCount', '{{count}} leagues', { count: filteredLeagues.filter(l => !l.isCustom).length })}
                  </p>
                )}
              </div>

              {/* Custom League Name - shown when "Muu" selected */}
              {leagueId === CUSTOM_LEAGUE_ID && (
                <div>
                  <label htmlFor="season-custom-league" className={labelStyle}>
                    {t('seasonDetailsModal.customLeagueLabel', 'Other league name')}
                  </label>
                  <input
                    id="season-custom-league"
                    type="text"
                    value={customLeagueName}
                    onChange={(e) => setCustomLeagueName(e.target.value)}
                    placeholder={t('seasonDetailsModal.customLeaguePlaceholder', 'Enter the official league name')}
                    className={inputBaseStyle}
                  />
                </div>
              )}

              {/* Start Date and End Date */}
              {/* Side by side only from 400px: below that a half-width date field clips its own date. */}
              <div className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-3">
                <div>
                  <label className={labelStyle}>
                    {t('seasonDetailsModal.startDateLabel', 'Start Date')}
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
                    {t('seasonDetailsModal.endDateLabel', 'End Date')}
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
                      {t('seasonDetailsModal.clubSeasonLabel', 'Season')}:
                    </span>
                    <span className="text-[15px] font-semibold text-ink">{calculatedClubSeason}</span>
                  </div>
                  <p className="mt-1 text-[13px] leading-snug text-ink-3">
                    {t('seasonDetailsModal.clubSeasonHint', 'Auto-calculated from start date. Usually your club\'s operating season.')}
                  </p>
                </div>
              )}

              {/* Period Count and Duration */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={labelStyle}>
                    {t('seasonDetailsModal.periodCountLabel', 'Periods')}
                  </label>
                  <NumericInput
                    allowEmpty
                    min={1}
                    max={2}
                    value={periodCount}
                    onValueChange={setPeriodCount}
                    placeholder={t('seasonDetailsModal.periodCountPlaceholder', 'e.g., 2')}
                    className={inputBaseStyle}
                  />
                </div>
                <div>
                  <label className={labelStyle}>
                    {t('seasonDetailsModal.periodDurationLabel', 'Minutes')}
                  </label>
                  <NumericInput
                    allowEmpty
                    min={1}
                    max={999}
                    value={periodDuration}
                    onValueChange={setPeriodDuration}
                    placeholder={t('seasonDetailsModal.periodDurationPlaceholder', 'e.g., 20')}
                    className={inputBaseStyle}
                  />
                </div>
              </div>

              {/* Notes */}
              <div>
                <label className={labelStyle}>
                  {t('seasonDetailsModal.notesLabel', 'Notes')}
                </label>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={t('seasonDetailsModal.notesPlaceholder', 'Enter any notes')}
                  rows={3}
                  className={textareaStyle}
                />
              </div>

              {/* Archived */}
              <ModalSwitch checked={archived} onToggle={() => setArchived(v => !v)}>
                {t('seasonDetailsModal.archivedLabel', 'Archived')}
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

export default SeasonDetailsModal;
