'use client';

import React, { useState, useMemo, useId } from 'react';
import { CollapsibleModalHeader, ModalStickyPrimary, ModalSwitch, secondaryButtonStyle, linkStyle, modalContainerStyle, cardStyle, sectionLabelStyle, labelStyle, inputBaseStyle, selectStyle, textareaStyle, inputErrorStyle, fieldErrorStyle, subtextStyle, segmentTrackStyle, segmentStyle, segmentSelectedStyle, segmentFitStyle, segmentFitSelectedStyle, badgeArchivedStyle } from '@/styles/modalStyles';
import { useHardwareBackSubLevel } from '@/hooks/useModalHardwareBack';
import { useTranslation } from 'react-i18next';
import TeamKitColorPicker from '@/components/TeamKitColorPicker';
import { HiOutlineCalendarDays, HiOutlineTrophy } from 'react-icons/hi2';
import { Team, Player, Tournament, Season } from '@/types';
import { getSeasonDisplayName, getTournamentDisplayName } from '@/utils/entityDisplayNames';
import {
  useAddTeamMutation,
  useUpdateTeamMutation,
  useTeamRosterQuery,
  useSetTeamRosterMutation
} from '@/hooks/useTeamQueries';
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import { queryKeys } from '@/config/queryKeys';
import { getTournaments, addTournament, updateTeamPlacement as updateTournamentTeamPlacement } from '@/utils/tournaments';
import { getSeasons, addSeason, updateTeamPlacement as updateSeasonTeamPlacement } from '@/utils/seasons';
import SeasonDetailsModal from './SeasonDetailsModal';
import TournamentDetailsModal from './TournamentDetailsModal';
import { getSavedGames } from '@/utils/savedGames';
import PlayerSelectionSection from './PlayerSelectionSection';
import { useSamePlayerQuestion } from './SamePlayerQuestion';
import { usePlayerTeamNames } from '@/hooks/usePlayerTeamNames';
import logger from '@/utils/logger';
import { AGE_GROUPS } from '@/config/gameOptions';
import { ageGroupLabel, knownGender } from '@/utils/ageGroupLabel';
import { useToast } from '@/contexts/ToastProvider';
import { useDataStore } from '@/hooks/useDataStore';
import { MODAL_BACKDROP, Z_LAYER } from '@/styles/modalStyles';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { teamMemberIds, sortPlayersByLastName } from '@/utils/gamePlayerList';

interface UnifiedTeamModalProps {
  isOpen: boolean;
  onClose: () => void;
  mode: 'create' | 'edit';
  teamId?: string | null;
  team?: Team | null;
  teams: Team[]; // For duplicate validation
  masterRoster: Player[];
  /** Adds a player to the shared player list; the picker then ticks them. */
  onAddPlayerToRoster?: (name: string, nickname?: string) => Promise<Player | null>;
}

/**
 * A list inside the card: plain hairline-separated rows (a card never holds a
 * card), the same recipe as the home lists - only a closing hairline below.
 */
const innerListStyle = 'border-b border-hairline';

const UnifiedTeamModal: React.FC<UnifiedTeamModalProps> = ({
  isOpen,
  onClose,
  mode,
  teamId,
  team,
  teams,
  masterRoster,
  onAddPlayerToRoster,
}) => {
  const { t } = useTranslation();
  const { userId } = useDataStore();

  // Team details state
  const [name, setName] = useState('');
  const [ageGroup, setAgeGroup] = useState('');
  const [notes, setNotes] = useState('');
  const [archived, setArchived] = useState(false);
  const [kitColor, setKitColor] = useState<string | undefined>(undefined);
  const [duplicateError, setDuplicateError] = useState<string | null>(null);

  // Context binding state (for differentiating teams with same name)
  // Note: Empty strings used for form control; converted to undefined on save (see handleSave)
  const [boundSeasonId, setBoundSeasonId] = useState<string>('');
  const [boundTournamentId, setBoundTournamentId] = useState<string>('');
  const [boundTournamentSeriesId, setBoundTournamentSeriesId] = useState<string>('');
  const [gameType, setGameType] = useState<'soccer' | 'futsal' | ''>('');
  const [activeTab, setActiveTab] = useState<'none' | 'season' | 'tournament'>('none');

  // Roster state
  const [selectedPlayerIds, setSelectedPlayerIds] = useState<string[]>([]);
  const [isEditingRoster, setIsEditingRoster] = useState(false);

  // Mutations
  const addTeamMutation = useAddTeamMutation();
  const updateTeamMutation = useUpdateTeamMutation();
  const setTeamRosterMutation = useSetTeamRosterMutation();

  // Query client for cache invalidation
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  // Query for existing roster (edit mode only)
  const { data: existingRoster = [], isSuccess: rosterLoaded, isError: rosterFailed } = useTeamRosterQuery(teamId || null);
  // Until the saved players are here (and the club roster they are ticked from),
  // the ticks say nothing about the team: no choosing, and a save leaves the
  // team's players alone instead of writing an empty or partial list over them.
  const rosterReady = mode === 'create' || (rosterLoaded && (existingRoster.length === 0 || masterRoster.length > 0));
  // The team's saved members. An archived member stays listed (and re-tickable) in the
  // picker even after an accidental untick; other archived players are not offered.
  const savedMemberIds = React.useMemo(() => new Set(existingRoster.map(p => p.id)), [existingRoster]);

  // Queries for tournaments and seasons (needed for context binding selectors)
  // Note: Loading states omitted intentionally - IndexedDB queries complete in <10ms
  // Adding spinners would cause unnecessary UI flicker for no user benefit
  const { data: tournaments = [] } = useQuery<Tournament[]>({
    queryKey: [...queryKeys.tournaments, userId],
    queryFn: () => getTournaments(userId),
    staleTime: 30000, // 30 seconds
    refetchOnWindowFocus: true,
  });

  const { data: seasons = [] } = useQuery<Season[]>({
    queryKey: [...queryKeys.seasons, userId],
    queryFn: () => getSeasons(userId),
    staleTime: 30000, // 30 seconds
    refetchOnWindowFocus: true,
  });

  const { data: savedGames = {} } = useQuery({
    queryKey: [...queryKeys.savedGames, userId],
    queryFn: () => getSavedGames(userId),
    enabled: !!teamId,
    staleTime: 30000, // 30 seconds
    refetchOnWindowFocus: true,
  });

  // Initialize form when modal opens or team changes
  React.useLayoutEffect(() => {
    if (isOpen) {
      if (mode === 'create') {
        // Reset for create mode
        setName('');
        setAgeGroup('');
        setNotes('');
        setArchived(false);
        setKitColor(undefined);
        setBoundSeasonId('');
        setBoundTournamentId('');
        setBoundTournamentSeriesId('');
        setGameType('');
        setActiveTab('none');
        setSelectedPlayerIds([]);
        setDuplicateError(null);
        setIsEditingRoster(false);
      } else if (team) {
        // Load existing team data for edit mode
        setName(team.name || '');
        setAgeGroup(team.ageGroup || '');
        setNotes(team.notes || '');
        setArchived(team.archived || false);
        setKitColor(team.color || undefined);
        setBoundSeasonId(team.boundSeasonId || '');
        setBoundTournamentId(team.boundTournamentId || '');
        setBoundTournamentSeriesId(team.boundTournamentSeriesId || '');
        setGameType(team.gameType || '');
        // Set activeTab based on existing bindings
        if (team.boundSeasonId) {
          setActiveTab('season');
        } else if (team.boundTournamentId) {
          setActiveTab('tournament');
        } else {
          setActiveTab('none');
        }
        setDuplicateError(null);
        setIsEditingRoster(false);
        // Roster will be loaded via query
      }
    }
  }, [isOpen, mode, team]);

  // Pre-select existing roster players when in edit mode: by id, with a name
  // fallback for old team rosters whose ids never matched the club roster (teamMemberIds)
  // - until the coach changes the choice: adding a player here refreshes the club
  // roster, which must not put the ticks back to what was saved.
  const choiceTouchedRef = React.useRef(false);
  React.useLayoutEffect(() => {
    choiceTouchedRef.current = false;
    // Never the team opened before this one.
    if (isOpen) setSelectedPlayerIds([]);
  }, [isOpen, mode, teamId]);
  React.useLayoutEffect(() => {
    if (!isOpen || choiceTouchedRef.current) return;
    if (mode === 'edit' && existingRoster.length > 0 && masterRoster.length > 0) {
      setSelectedPlayerIds(teamMemberIds(existingRoster, masterRoster));
    }
  }, [isOpen, mode, teamId, existingRoster, masterRoster]);
  const changeSelectedPlayers = (next: React.SetStateAction<string[]>) => {
    choiceTouchedRef.current = true;
    setSelectedPlayerIds(next);
  };

  const { askSamePlayer, samePlayerDialog } = useSamePlayerQuestion(masterRoster);
  const teamNamesByPlayer = usePlayerTeamNames(isOpen && isEditingRoster);

  /** A new player from the picker: into the shared player list, and ticked here. */
  const addPlayerToTeam = async (playerName: string, nickname?: string): Promise<true | string> => {
    if (!onAddPlayerToRoster) return '';
    const key = playerName.trim().toLowerCase();
    if (masterRoster.some((p) => p.name.trim().toLowerCase() === key)) {
      return t('playerDetailsModal.duplicateNameError', 'A player with this name already exists');
    }
    const same = await askSamePlayer(playerName);
    if (same === 'dismissed') return '';
    if (same !== 'different' && same.archived && !savedMemberIds.has(same.id)) {
      return t('gameSettingsModal.playerIsArchived', '{{name}} is archived - restore them in the player list first.', { name: same.name });
    }
    const player = same === 'different' ? await onAddPlayerToRoster(playerName, nickname) : same;
    if (!player) return t('gameSettingsModal.addToClubRosterFailed', 'Adding the player failed. Please try again.');
    changeSelectedPlayers((prev) => (prev.includes(player.id) ? prev : [...prev, player.id]));
    return true;
  };

  // Clear duplicate error when name or context changes
  React.useLayoutEffect(() => {
    if (duplicateError) {
      setDuplicateError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, boundSeasonId, boundTournamentId, gameType]);

  // Get the selected season/tournament for auto-inheritance
  const selectedSeason = boundSeasonId ? seasons.find(s => s.id === boundSeasonId) : null;
  const selectedTournament = boundTournamentId ? tournaments.find(t => t.id === boundTournamentId) : null;

  // Derived gameType from association (for display purposes)
  const inheritedGameType = selectedSeason?.gameType || selectedTournament?.gameType;
  const hasAssociation = !!boundSeasonId || !!boundTournamentId;

  // Sort seasons by startDate (newest first), then by name for consistent dropdown order
  const sortedSeasons = useMemo(() => {
    return [...seasons]
      .filter(s => !s.archived)
      .sort((a, b) => {
        // Sort by startDate descending (newest first), nulls last
        if (a.startDate && b.startDate) {
          const dateCompare = b.startDate.localeCompare(a.startDate);
          if (dateCompare !== 0) return dateCompare;
        } else if (a.startDate) {
          return -1;
        } else if (b.startDate) {
          return 1;
        }
        // Secondary sort by name
        return a.name.localeCompare(b.name);
      });
  }, [seasons]);

  // Sort tournaments by startDate (newest first), then by name for consistent dropdown order
  const sortedTournaments = useMemo(() => {
    return [...tournaments]
      .filter(t => !t.archived)
      .sort((a, b) => {
        // Sort by startDate descending (newest first), nulls last
        if (a.startDate && b.startDate) {
          const dateCompare = b.startDate.localeCompare(a.startDate);
          if (dateCompare !== 0) return dateCompare;
        } else if (a.startDate) {
          return -1;
        } else if (b.startDate) {
          return 1;
        }
        // Secondary sort by name
        return a.name.localeCompare(b.name);
      });
  }, [tournaments]);

  // Handle tab change - clears the other binding
  const handleTabChange = (tab: 'none' | 'season' | 'tournament') => {
    setActiveTab(tab);
    if (tab === 'none') {
      setBoundSeasonId('');
      setBoundTournamentId('');
      setBoundTournamentSeriesId('');
    } else if (tab === 'season') {
      setBoundTournamentId('');
      setBoundTournamentSeriesId('');
    } else if (tab === 'tournament') {
      setBoundSeasonId('');
    }
  };

  // Handle season selection - inherits properties. `created` is a league just
  // made from this form ("Luo uusi"), which the list may not hold yet.
  const handleSeasonChange = (seasonId: string, created?: Season) => {
    setBoundSeasonId(seasonId);

    if (seasonId) {
      const season = created ?? seasons.find(s => s.id === seasonId);
      if (season) {
        // Inherit gameType from season
        if (season.gameType) {
          setGameType(season.gameType);
        }
        // Prefill ageGroup from season (only if not already set)
        if (season.ageGroup && !ageGroup) {
          setAgeGroup(season.ageGroup);
        }
      }
    }
  };

  // Handle tournament selection - inherits properties
  const handleTournamentChange = (tournamentId: string, created?: Tournament) => {
    setBoundTournamentId(tournamentId);
    // Clear series when tournament changes (series belong to specific tournament)
    setBoundTournamentSeriesId('');

    if (tournamentId) {
      const tournament = created ?? tournaments.find(t => t.id === tournamentId);
      if (tournament) {
        // Inherit gameType from tournament
        if (tournament.gameType) {
          setGameType(tournament.gameType);
        }
        // Prefill ageGroup from tournament (only if not already set)
        if (tournament.ageGroup && !ageGroup) {
          setAgeGroup(tournament.ageGroup);
        }
      }
    }
  };

  /**
   * "Luo uusi" under the league / tournament choice: the competition's own
   * create form opens over this one, and the new competition comes back
   * already chosen - so a coach with no competitions yet is not stuck in front
   * of an empty list.
   */
  const [createCompetitionKind, setCreateCompetitionKind] = useState<'season' | 'tournament' | null>(null);
  const addSeasonMutation = useMutation<Season | null, Error, Partial<Season> & { name: string }>({
    mutationFn: async ({ name: seasonName, ...extra }) => addSeason(seasonName, extra, userId),
    onSuccess: (created) => {
      if (!created) return; // duplicate name: the create form says so and stays open
      queryClient.invalidateQueries({ queryKey: [...queryKeys.seasons, userId] });
      setActiveTab('season');
      setBoundTournamentId('');
      setBoundTournamentSeriesId('');
      handleSeasonChange(created.id, created);
    },
  });
  const addTournamentMutation = useMutation<Tournament | null, Error, Partial<Tournament> & { name: string }>({
    mutationFn: async ({ name: tournamentName, ...extra }) => addTournament(tournamentName, extra, userId),
    onSuccess: (created) => {
      if (!created) return;
      queryClient.invalidateQueries({ queryKey: [...queryKeys.tournaments, userId] });
      setActiveTab('tournament');
      setBoundSeasonId('');
      handleTournamentChange(created.id, created);
    },
  });

  // Mutation for updating team placement with optimistic updates (user-scoped)
  const updatePlacementMutation = useMutation({
    mutationFn: async ({
      type,
      id,
      teamId,
      placement
    }: {
      type: 'tournament' | 'season';
      id: string;
      teamId: string;
      placement: number | null;
    }) => {
      if (type === 'tournament') {
        return await updateTournamentTeamPlacement(id, teamId, placement, undefined, undefined, userId);
      } else {
        return await updateSeasonTeamPlacement(id, teamId, placement, undefined, undefined, userId);
      }
    },
    onMutate: async ({ type, id, teamId: mutationTeamId, placement }) => {
      const queryKey = type === 'tournament' ? [...queryKeys.tournaments, userId] : [...queryKeys.seasons, userId];

      // Cancel any outgoing refetches to avoid overwriting our optimistic update
      await queryClient.cancelQueries({ queryKey });

      // Snapshot the previous value for rollback
      const previousData = queryClient.getQueryData(queryKey);

      // Optimistically update the cache
      queryClient.setQueryData(queryKey, (old: Tournament[] | Season[] | undefined) => {
        if (!old) return old;

        return old.map((item) => {
          if (item.id !== id) return item;

          // Update the placement for this team
          const updatedItem = { ...item };
          if (placement === null) {
            // Remove placement
            if (updatedItem.teamPlacements) {
               
              const { [mutationTeamId]: _removed, ...rest } = updatedItem.teamPlacements;
              updatedItem.teamPlacements = Object.keys(rest).length > 0 ? rest : undefined;
            }
          } else {
            // Set or update placement
            updatedItem.teamPlacements = {
              ...updatedItem.teamPlacements,
              [mutationTeamId]: {
                placement,
                ...(updatedItem.teamPlacements?.[mutationTeamId]?.award && {
                  award: updatedItem.teamPlacements[mutationTeamId].award
                }),
                ...(updatedItem.teamPlacements?.[mutationTeamId]?.note && {
                  note: updatedItem.teamPlacements[mutationTeamId].note
                }),
              },
            };
          }

          return updatedItem;
        });
      });

      // Return context with previous data for rollback
      return { previousData, queryKey };
    },
    onError: (error, variables, context) => {
      // Rollback to previous data on error
      if (context?.previousData && context?.queryKey) {
        queryClient.setQueryData(context.queryKey, context.previousData);
      }

      logger.error(`Failed to update ${variables.type} placement:`, error);
      showToast(
        t('unifiedTeamModal.placementUpdateFailed', 'Failed to update placement'),
        'error'
      );
    },
    onSuccess: (data, variables) => {
      // Refetch to ensure we have the latest server data
      const queryKey = variables.type === 'tournament' ? [...queryKeys.tournaments, userId] : [...queryKeys.seasons, userId];
      queryClient.invalidateQueries({ queryKey });

      showToast(
        t('unifiedTeamModal.placementUpdated', 'Placement updated successfully'),
        'success'
      );
    },
  });

  // Calculate tournaments/seasons where this team has played games OR has a placement assigned
  const teamHistory = useMemo(() => {
    if (!teamId) return { tournaments: [], seasons: [] };

    const teamTournaments = tournaments.filter(t => {
      // Show if team has games in this tournament OR has a placement assigned
      const hasGames = Object.values(savedGames).some(game =>
        game.teamId === teamId && game.tournamentId === t.id
      );
      const hasPlacement = !!t.teamPlacements?.[teamId];
      return hasGames || hasPlacement;
    });

    const teamSeasons = seasons.filter(s => {
      // Show if team has games in this season OR has a placement assigned
      const hasGames = Object.values(savedGames).some(game =>
        game.teamId === teamId && game.seasonId === s.id
      );
      const hasPlacement = !!s.teamPlacements?.[teamId];
      return hasGames || hasPlacement;
    });

    return { tournaments: teamTournaments, seasons: teamSeasons };
  }, [teamId, tournaments, seasons, savedGames]);

  // Handler for updating team placement in tournaments/seasons
  const handlePlacementChange = (
    type: 'tournament' | 'season',
    id: string,
    placementValue: string
  ) => {
    if (!teamId) return;

    const placement = placementValue === '' ? null : parseInt(placementValue, 10);

    updatePlacementMutation.mutate({
      type,
      id,
      teamId,
      placement,
    });
  };

  const handleSave = async () => {
    const trimmedName = name.trim();

    if (!trimmedName) {
      setDuplicateError(t('teamManager.nameRequired', 'Team name is required'));
      return;
    }

    // Check for duplicate using composite key (name + context bindings)
    // Teams with same name can exist if they have different context
    const normalizedName = trimmedName.toLowerCase();
    const existingTeam = teams.find(t => {
      if (t.id === team?.id) return false; // Skip self in edit mode
      if (t.name.toLowerCase() !== normalizedName) return false;
      // Names match - check if context also matches (would be duplicate)
      const sameSeasonBinding = (t.boundSeasonId || '') === boundSeasonId;
      const sameTournamentBinding = (t.boundTournamentId || '') === boundTournamentId;
      const sameGameType = (t.gameType || '') === gameType;
      return sameSeasonBinding && sameTournamentBinding && sameGameType;
    });

    if (existingTeam) {
      setDuplicateError(
        t('teamManager.duplicateNameError',
          'A team named "{{name}}" already exists. Please choose a different name.',
          { name: existingTeam.name }
        )
      );
      return;
    }

    try {
      if (mode === 'create') {
        // Create new team (data layer normalizes empty strings to undefined)
        const newTeam = await addTeamMutation.mutateAsync({
          name: trimmedName,
          ageGroup: ageGroup || undefined,
          notes: notes || undefined,
          color: kitColor,
          archived,
          boundSeasonId: boundSeasonId || undefined,
          boundTournamentId: boundTournamentId || undefined,
          boundTournamentSeriesId: boundTournamentSeriesId || undefined,
          gameType: gameType || undefined,
        });

        // Set roster if players were selected
        if (selectedPlayerIds.length > 0 && newTeam) {
          const rosterPlayers = masterRoster.filter(p => selectedPlayerIds.includes(p.id));
          await setTeamRosterMutation.mutateAsync({
            teamId: newTeam.id,
            roster: rosterPlayers,
          });
        }
      } else {
        // Update existing team (data layer normalizes empty strings to undefined)
        if (!team) return;

        await updateTeamMutation.mutateAsync({
          teamId: team.id,
          updates: {
            name: trimmedName,
            ageGroup: ageGroup || undefined,
            notes: notes || undefined,
            color: kitColor,
            archived,
            boundSeasonId: boundSeasonId || undefined,
            boundTournamentId: boundTournamentId || undefined,
            boundTournamentSeriesId: boundTournamentSeriesId || undefined,
            gameType: gameType || undefined,
          },
        });

        // Update roster
        if (rosterReady) {
          const rosterPlayers = masterRoster.filter(p => selectedPlayerIds.includes(p.id));
          await setTeamRosterMutation.mutateAsync({
            teamId: team.id,
            roster: rosterPlayers,
          });
        }
      }

      onClose();
    } catch (error) {
      logger.error('Failed to save team:', error);

      // Show user-visible error
      if (error && typeof error === 'object' && 'name' in error) {
        if ((error as { name: string }).name === 'AlreadyExistsError') {
          setDuplicateError(
            t('teamManager.duplicateNameError',
              'A team named "{{name}}" already exists. Please choose a different name.')
          );
        } else if (error instanceof Error && error.message.includes('Lock acquisition timeout')) {
          // Device was busy — the team may have been created. Show toast and close.
          showToast(t('common.errorOccurred', 'Something went wrong. Please try again.'), 'error');
        } else {
          showToast(t('common.errorOccurred', 'Something went wrong. Please try again.'), 'error');
        }
      } else {
        showToast(t('common.errorOccurred', 'Something went wrong. Please try again.'), 'error');
      }
    }
  };

  const handleCancel = () => {
    onClose();
  };

  // PREEMPTIVE sub-guards (not useModalHardwareBack) so back never relies on the
  // fragile re-arm-after-a-back that fails on Android WebViews and would exit the
  // app. Two stacked levels: back in the roster-edit sub-mode steps to the team
  // form; back in the team form cancels the dialog; back#N still reaches the
  // parent manager's sentinel.
  useHardwareBackSubLevel(isOpen, handleCancel);
  useHardwareBackSubLevel(isOpen && isEditingRoster, () => setIsEditingRoster(false));

  const isPending = addTeamMutation.isPending || updateTeamMutation.isPending || setTeamRosterMutation.isPending;

  const modalTitleId = useId();

  // The create form or the question over this one owns Escape while it is open.
  useEscapeToClose(isOpen, onClose, createCompetitionKind === null && !samePlayerDialog);


  if (!isOpen) return null;

  return (
    <div className={`${MODAL_BACKDROP} ${Z_LAYER.modalNested}`} role="dialog" aria-modal="true" aria-labelledby={modalTitleId}>
      <div className={`${modalContainerStyle} h-full w-full relative`}>

        {/* Chrome slimming: X-header (Cancel; in roster-edit sub-mode the X
            returns to the team form) + sticky primary. */}
        <div className="relative z-10">
          <CollapsibleModalHeader
          titleId={modalTitleId}
            title={mode === 'create'
              ? t('unifiedTeamModal.createTitle', 'Create Team')
              : team?.name || t('unifiedTeamModal.editTitle', 'Edit Team')}
            onClose={isEditingRoster ? () => setIsEditingRoster(false) : handleCancel}
            closeLabel={t('common.cancel', 'Cancel')}
          />
        </div>

        {/* Content */}
        <div
          className={`flex-1 min-h-0 px-4 pt-3 ${isEditingRoster ? 'pb-4' : 'pb-6'} relative z-10 flex flex-col ${isEditingRoster ? '' : 'overflow-y-auto'}`}
        >
          <div className={isEditingRoster ? 'flex-1 min-h-0 overflow-y-auto' : `${cardStyle} shrink-0`}>
              <div className={`space-y-5 ${isEditingRoster ? 'flex flex-col h-full' : ''}`}>
                {!isEditingRoster && (
                  <>
                    {/* Name */}
                    <div>
                      <label className={labelStyle}>
                        {t('teamDetailsModal.nameLabel', 'Team Name')} *
                      </label>
                      <input
                        type="text"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder={t('teamDetailsModal.namePlaceholder', 'Enter team name')}
                        className={`${inputBaseStyle} ${duplicateError ? inputErrorStyle : ''}`}
                        required
                      />
                      {duplicateError && (
                        <p className={fieldErrorStyle}>{duplicateError}</p>
                      )}
                    </div>

                    {/* Age Group */}
                    <div>
                      <label className={labelStyle}>
                        {t('teamDetailsModal.ageGroupLabel', 'Age Group')}
                      </label>
                      <select
                        value={ageGroup}
                        onChange={(e) => setAgeGroup(e.target.value)}
                        className={selectStyle}
                      >
                        <option value="">{t('teamDetailsModal.selectAgeGroup', 'Select Age Group')}</option>
                        {AGE_GROUPS.map((ag) => (
                          <option key={ag} value={ag}>
                            {ageGroupLabel(ag, knownGender(selectedSeason, selectedTournament))}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Team Context Section */}
                    <div className="border-t border-hairline pt-5">
                      <h4 className={`${sectionLabelStyle} mb-3`}>
                        {t('teamDetailsModal.contextSection', 'Team Context')}
                      </h4>

                      {/* Tab buttons - same style as NewGameSetupModal */}
                      <div className={`${segmentTrackStyle} mb-3`}>
                        <button
                          type="button"
                          onClick={() => handleTabChange('none')}
                          aria-pressed={activeTab === 'none'}
                          className={activeTab === 'none' ? segmentSelectedStyle : segmentStyle}
                        >
                          {t('gameSettingsModal.eiMitaan', 'None')}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleTabChange('season')}
                          aria-pressed={activeTab === 'season'}
                          className={activeTab === 'season' ? segmentSelectedStyle : segmentStyle}
                        >
                          {t('gameSettingsModal.kausi', 'League')}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleTabChange('tournament')}
                          aria-pressed={activeTab === 'tournament'}
                          className={activeTab === 'tournament' ? segmentSelectedStyle : segmentStyle}
                        >
                          {t('gameSettingsModal.turnaus', 'Tournament')}
                        </button>
                      </div>

                      {/* Season Selection */}
                      {activeTab === 'season' && (
                        <div className="mb-3">
                          <select
                            value={boundSeasonId}
                            onChange={(e) => handleSeasonChange(e.target.value)}
                            className={selectStyle}
                          >
                            <option value="">{t('newGameSetupModal.selectSeason', 'Select League')}</option>
                            {sortedSeasons.map((s) => (
                              <option key={s.id} value={s.id}>
                                {getSeasonDisplayName(s)}
                              </option>
                            ))}
                          </select>
                          {sortedSeasons.length === 0 && (
                            <p className={`${subtextStyle} mt-2`} data-testid="team-no-seasons-hint">
                              {t('unifiedTeamModal.noSeasonsHint', 'No leagues yet. Create one and it is chosen for this team.')}
                            </p>
                          )}
                          <button
                            type="button"
                            onClick={() => setCreateCompetitionKind('season')}
                            className={`${linkStyle} mt-2 min-h-11`}
                            data-testid="team-create-season"
                          >
                            {t('unifiedTeamModal.createSeason', '+ New league')}
                          </button>
                        </div>
                      )}

                      {/* Tournament Selection */}
                      {activeTab === 'tournament' && (
                        <div className="mb-3">
                          <select
                            value={boundTournamentId}
                            onChange={(e) => handleTournamentChange(e.target.value)}
                            className={selectStyle}
                          >
                            <option value="">{t('newGameSetupModal.selectTournament', 'Select Tournament')}</option>
                            {sortedTournaments.map((tourn) => (
                              <option key={tourn.id} value={tourn.id}>
                                {getTournamentDisplayName(tourn)}
                              </option>
                            ))}
                          </select>
                          {sortedTournaments.length === 0 && (
                            <p className={`${subtextStyle} mt-2`} data-testid="team-no-tournaments-hint">
                              {t('unifiedTeamModal.noTournamentsHint', 'No tournaments yet. Create one and it is chosen for this team.')}
                            </p>
                          )}
                          <button
                            type="button"
                            onClick={() => setCreateCompetitionKind('tournament')}
                            className={`${linkStyle} mt-2 min-h-11`}
                            data-testid="team-create-tournament"
                          >
                            {t('unifiedTeamModal.createTournament', '+ New tournament')}
                          </button>
                        </div>
                      )}

                      {/* Tournament Series Selection - only show if tournament has series */}
                      {activeTab === 'tournament' && boundTournamentId && selectedTournament?.series && selectedTournament.series.length > 0 && (
                        <div className="mb-3">
                          <label htmlFor="boundTournamentSeriesSelect" className={labelStyle}>
                            {t('teamDetailsModal.seriesLabel', 'Level')}
                          </label>
                          <select
                            id="boundTournamentSeriesSelect"
                            value={boundTournamentSeriesId}
                            onChange={(e) => setBoundTournamentSeriesId(e.target.value)}
                            className={selectStyle}
                          >
                            <option value="">{t('teamDetailsModal.selectSeries', 'Select level')}</option>
                            {selectedTournament.series.map((series) => (
                              <option key={series.id} value={series.id}>
                                {t(`common.level${series.level}`, series.level)}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      {/* Game Type - inherited from association or manual selection */}
                      <div>
                        <label id="team-game-type-label" className={labelStyle}>
                          {t('teamDetailsModal.gameTypeLabel', 'Game Type')}
                          {hasAssociation && inheritedGameType && (
                            <span className="ml-2 text-ink-3">
                              ({t('teamDetailsModal.inheritedFromAssociation', 'from association')})
                            </span>
                          )}
                        </label>
                        {hasAssociation && inheritedGameType ? (
                          // Show inherited value as read-only
                          <div className={`${inputBaseStyle} flex items-center text-ink-2 opacity-80`}>
                            {inheritedGameType === 'soccer' ? t('common.gameTypeSoccer', 'Soccer') : t('common.gameTypeFutsal', 'Futsal')}
                          </div>
                        ) : (
                          // Manual selection when no association: the app's segmented sport choice
                          // (as on a new game), "Any" first (empty = any sport).
                          <div role="group" aria-labelledby="team-game-type-label" className={segmentTrackStyle} data-testid="team-game-type">
                            {([
                              ['', t('teamDetailsModal.anyGameType', 'Any')],
                              ['soccer', t('common.gameTypeSoccer', 'Soccer')],
                              ['futsal', t('common.gameTypeFutsal', 'Futsal')],
                            ] as const).map(([value, label]) => (
                              <button
                                key={value || 'any'}
                                type="button"
                                onClick={() => setGameType(value)}
                                aria-pressed={gameType === value}
                                // Sized to the label, never wrapped: "Mikä tahansa" is the longest and
                                // broke onto two lines at 360 px when the three were equal width.
                                className={gameType === value ? segmentFitSelectedStyle : segmentFitStyle}
                                data-testid={`team-game-type-${value || 'any'}`}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Notes */}
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="block font-ui text-[13px] font-medium text-ink-2">
                          {t('teamDetailsModal.notesLabel', 'Notes')}
                        </label>
                        <span className="font-ui text-xs text-ink-3">
                          {notes.length}/1000
                        </span>
                      </div>
                      <textarea
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder={t('teamDetailsModal.notesPlaceholder', 'Enter team notes or description')}
                        className={textareaStyle}
                        rows={3}
                        maxLength={1000}
                      />
                    </div>

                    {/* Kit colour - sits after notes so the required name and
                        the format fields come first; a colour is optional and
                        nobody should have to scroll past it to save a team. */}
                    <TeamKitColorPicker
                      value={kitColor}
                      onChange={setKitColor}
                      disabled={isPending}
                    />

                    {/* Archived */}
                    <ModalSwitch checked={archived} onToggle={() => setArchived(v => !v)}>
                      {t('teamDetailsModal.archivedLabel', 'Archived')}
                    </ModalSwitch>

                    {/* Tournament & Season Placements Section */}
                    {teamId && (teamHistory.tournaments.length > 0 || teamHistory.seasons.length > 0) && (
                      <div className="mt-2">
                        <label className={`${sectionLabelStyle} block mb-2.5`}>
                          {t('unifiedTeamModal.placementsTitle', 'Tournament & League Placements')} ({teamHistory.tournaments.length + teamHistory.seasons.length})
                        </label>

                        <div className={`${innerListStyle}`}>
                          {/* Tournaments */}
                          {teamHistory.tournaments.map((tournament) => {
                            const placement = tournament.teamPlacements?.[teamId!]?.placement || '';
                            return (
                              <div
                                key={tournament.id}
                                className="py-4 font-ui border-t border-hairline first:border-t-0"
                              >
                                <div className="flex items-center gap-2 mb-2">
                                  <HiOutlineTrophy className="w-5 h-5 shrink-0 text-ink-3" aria-hidden="true" />
                                  <span className="font-ui text-[15px] font-semibold text-ink">
                                    {getTournamentDisplayName(tournament)}
                                  </span>
                                </div>
                                <select
                                  value={placement}
                                  onChange={(e) => handlePlacementChange('tournament', tournament.id, e.target.value)}
                                  disabled={updatePlacementMutation.isPending}
                                  aria-label={t('unifiedTeamModal.tournamentPlacementFor', 'Tournament placement for {{name}}', { name: tournament.name })}
                                  className={selectStyle}
                                >
                                  <option value="">{t('unifiedTeamModal.selectPlacement', 'Select placement...')}</option>
                                  <option value="1">{t('unifiedTeamModal.placement1st', '1st Place 🥇')}</option>
                                  <option value="2">{t('unifiedTeamModal.placement2nd', '2nd Place 🥈')}</option>
                                  <option value="3">{t('unifiedTeamModal.placement3rd', '3rd Place 🥉')}</option>
                                  <option value="4">{t('unifiedTeamModal.placement4th', '4th Place')}</option>
                                  <option value="5">{t('unifiedTeamModal.placement5th', '5th Place')}</option>
                                  <option value="6">{t('unifiedTeamModal.placement6th', '6th Place')}</option>
                                  <option value="7">{t('unifiedTeamModal.placement7th', '7th Place')}</option>
                                  <option value="8">{t('unifiedTeamModal.placement8th', '8th Place')}</option>
                                  <option value="9">{t('unifiedTeamModal.placement9th', '9th Place')}</option>
                                  <option value="10">{t('unifiedTeamModal.placement10th', '10th Place')}</option>
                                </select>
                              </div>
                            );
                          })}

                          {/* Seasons */}
                          {teamHistory.seasons.map((season) => {
                            const placement = season.teamPlacements?.[teamId!]?.placement || '';
                            return (
                              <div
                                key={season.id}
                                className="py-4 font-ui border-t border-hairline first:border-t-0"
                              >
                                <div className="flex items-center gap-2 mb-2">
                                  <HiOutlineCalendarDays className="w-5 h-5 shrink-0 text-ink-3" aria-hidden="true" />
                                  <span className="font-ui text-[15px] font-semibold text-ink">
                                    {getSeasonDisplayName(season)}
                                  </span>
                                </div>
                                <select
                                  value={placement}
                                  onChange={(e) => handlePlacementChange('season', season.id, e.target.value)}
                                  disabled={updatePlacementMutation.isPending}
                                  aria-label={t('unifiedTeamModal.seasonPlacementFor', 'Season placement for {{name}}', { name: season.name })}
                                  className={selectStyle}
                                >
                                  <option value="">{t('unifiedTeamModal.selectPlacement', 'Select placement...')}</option>
                                  <option value="1">{t('unifiedTeamModal.placement1st', '1st Place 🥇')}</option>
                                  <option value="2">{t('unifiedTeamModal.placement2nd', '2nd Place 🥈')}</option>
                                  <option value="3">{t('unifiedTeamModal.placement3rd', '3rd Place 🥉')}</option>
                                  <option value="4">{t('unifiedTeamModal.placement4th', '4th Place')}</option>
                                  <option value="5">{t('unifiedTeamModal.placement5th', '5th Place')}</option>
                                  <option value="6">{t('unifiedTeamModal.placement6th', '6th Place')}</option>
                                  <option value="7">{t('unifiedTeamModal.placement7th', '7th Place')}</option>
                                  <option value="8">{t('unifiedTeamModal.placement8th', '8th Place')}</option>
                                  <option value="9">{t('unifiedTeamModal.placement9th', '9th Place')}</option>
                                  <option value="10">{t('unifiedTeamModal.placement10th', '10th Place')}</option>
                                </select>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </>
                )}

                {/* Roster Section */}
                <div className={isEditingRoster ? 'flex flex-col flex-1 min-h-0' : ''}>
                  {!isEditingRoster ? (
                    <>
                      {/* Roster Header */}
                      <div className="flex items-center justify-between mb-2">
                        <span className={`${sectionLabelStyle} whitespace-nowrap`}>
                          {t('unifiedTeamModal.roster', 'Players')}{rosterReady && ` (${selectedPlayerIds.length})`}
                        </span>
                        <button
                          type="button"
                          onClick={() => setIsEditingRoster(true)}
                          disabled={!rosterReady}
                          aria-label={t('unifiedTeamModal.editRoster', 'Edit players')}
                          className={`${secondaryButtonStyle} shrink-0`}
                        >
                          {t('common.edit', 'Edit')}
                        </button>
                      </div>

                      {/* Player List */}
                      <div className={selectedPlayerIds.length === 0 ? '' : `${innerListStyle}`}>
                        {selectedPlayerIds.length === 0 ? (
                          <div className={`text-center py-4 ${subtextStyle}`}>
                            {rosterReady
                              ? t('unifiedTeamModal.noPlayersSelected', 'No players selected. Add players under "Edit players".')
                              : rosterFailed
                                ? t('common.errorOccurred', 'Something went wrong. Please try again.')
                                : t('common.loading', 'Loading...')}
                          </div>
                        ) : (
                          sortPlayersByLastName(masterRoster.filter(p => selectedPlayerIds.includes(p.id)))
                            .map((player) => (
                              <div
                                key={player.id}
                                className="min-h-14 py-3 flex items-center font-ui border-t border-hairline first:border-t-0"
                              >
                                <div className="flex items-center gap-3">
                                  <span className="font-ui text-base font-medium text-ink">
                                    {player.name}
                                    {player.nickname ? <span className="text-ink-3"> ({player.nickname})</span> : ''}
                                    {player.archived && (
                                      <span className={`${badgeArchivedStyle} ml-2`}>
                                        {t('rosterSettingsModal.archivedBadge', 'archived')}
                                      </span>
                                    )}
                                  </span>
                                </div>
                              </div>
                            ))
                        )}
                      </div>
                      {/* The add path, visible without first finding "Edit Roster": a player
                          added to the club roster is picked into the team from here. */}
                      <button
                        type="button"
                        onClick={() => setIsEditingRoster(true)}
                        disabled={!rosterReady}
                        data-testid="team-add-players"
                        className={`${secondaryButtonStyle} w-full mt-3`}
                      >
                        + {t('unifiedTeamModal.addPlayers', 'Add players')}
                      </button>
                    </>
                  ) : (
                    <>
                      {/* Player Selection - Flexible height to stretch to buttons */}
                      <div className="flex-1 min-h-0 flex flex-col">
                        <PlayerSelectionSection
                          availablePlayers={masterRoster.filter(p => !p.archived || savedMemberIds.has(p.id))}
                          selectedPlayerIds={selectedPlayerIds}
                          onSelectedPlayersChange={changeSelectedPlayers}
                          title={t('unifiedTeamModal.selectPlayers', 'Select Players for Team')}
                          playersSelectedText={t('teamRosterModal.selected', 'selected')}
                          selectAllText={t('teamRosterModal.selectAll', 'Select All')}
                          noPlayersText={
                            onAddPlayerToRoster
                              ? t('newGameSetupModal.noPlayersAddInline', 'Add players here. First names are enough.')
                              : t('teamRosterModal.noAvailablePlayers', 'All players are already in the team.')
                          }
                          emptyTitle={t('newGameSetupModal.noPlayersTitle', 'No players in the team yet')}
                          emptyAddLabel={t('newGameSetupModal.addPlayersButton', 'Add players')}
                          teamNamesByPlayer={teamNamesByPlayer}
                          onAddPlayer={onAddPlayerToRoster ? addPlayerToTeam : undefined}
                          addPlayerLabel={t('gameSettingsModal.addToClubRoster', 'Add new player')}
                          addPlayerConfirmLabel={t('common.add', 'Add')}
                          addPlayerPlaceholder={t('gameSettingsModal.addToClubRosterPlaceholder', 'New player name')}
                          addPlayerNicknamePlaceholder={t('gameSettingsModal.addToClubRosterNickname', 'Nickname (shown on the disc)')}
                          disabled={isPending}
                          useFlexHeight={true}
                        />
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>
        </div>

        {/* Footer */}
        {isEditingRoster ? (
          <ModalStickyPrimary onClick={() => setIsEditingRoster(false)} dataTestId="tour-roster-done">
            {t('common.doneButton', 'Done')}
          </ModalStickyPrimary>
        ) : (
          <ModalStickyPrimary onClick={handleSave} disabled={isPending} dataTestId="tour-save-team">
            {isPending
              ? t('common.saving', 'Saving...')
              : mode === 'create'
              ? t('common.create', 'Create')
              : t('unifiedTeamModal.saveChanges', 'Save Changes')}
          </ModalStickyPrimary>
        )}
      </div>

      {samePlayerDialog}

      {/* "Luo uusi": the competition's create form, over this one. */}
      {createCompetitionKind === 'season' && (
        <SeasonDetailsModal
          isOpen
          mode="create"
          onClose={() => setCreateCompetitionKind(null)}
          addSeasonMutation={addSeasonMutation}
        />
      )}
      {createCompetitionKind === 'tournament' && (
        <TournamentDetailsModal
          isOpen
          mode="create"
          onClose={() => setCreateCompetitionKind(null)}
          masterRoster={masterRoster}
          addTournamentMutation={addTournamentMutation}
        />
      )}
    </div>
  );
};

export default UnifiedTeamModal;
