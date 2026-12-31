'use client';

import { useRememberedListSetting, isBoolean, isOneOf } from '@/hooks/useRememberedListSetting';
import { matchesSearch, playerSearchFields } from '@/utils/listSearch';
import { sortPlayersByLastName } from '@/utils/gamePlayerList';
import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  CollapsibleModalHeader,
  useCollapsingHeader,
  primaryButtonStyle,
  groupedListStyle,
  listRowStyle,
  searchInputStyle,
  selectStyle,
  popoverMenuStyle,
  popoverItemStyle,
  iconButtonEditStyle,
  badgeArchivedStyle,
  modalContainerStyle,
  linkStyle,
  subtextStyle,
} from '@/styles/modalStyles';
import type { Player } from '@/types'; // Import Player type from the central types file
import {
    HiOutlineTrash,
    HiOutlineChartBar,
    HiOutlineEllipsisVertical,
    HiOutlineGlobeAlt,
    HiOutlineMagnifyingGlass,
    HiOutlinePlus,
    HiOutlineUsers,
  HiOutlineArchiveBox,
  HiOutlineArrowUturnLeft,
} from 'react-icons/hi2';
import { useTranslation } from 'react-i18next';
import ConfirmationModal from './ConfirmationModal';
import PlayerDetailsModal from './PlayerDetailsModal';
import { useResourceLimit } from '@/hooks/usePremium';
import { useDropdownPosition } from '@/hooks/useDropdownPosition';
import { extractTimestampFromId } from '@/utils/idGenerator';
import { EmptyCard, FailedCard } from '@/components/StateCards';
import { MODAL_BACKDROP, Z_LAYER } from '@/styles/modalStyles';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';

/** How long row taps are ignored after a player form closes (a double tap's second half). */
const CHILD_FORM_TAP_GUARD_MS = 400;

interface RosterSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  availablePlayers: Player[];
  /**
   * @deprecated Use onUpdatePlayer instead. Will be removed in a future version.
   * This prop is no longer used internally.
   */
  onRenamePlayer: (playerId: string, playerData: { name: string; nickname: string }) => void;
  /**
   * @deprecated Use onUpdatePlayer instead. Will be removed in a future version.
   * This prop is no longer used internally.
   */
  onSetJerseyNumber: (playerId: string, number: string) => void;
  /**
   * @deprecated Use onUpdatePlayer instead. Will be removed in a future version.
   * This prop is no longer used internally.
   */
  onSetPlayerNotes: (playerId: string, notes: string) => void;
  onUpdatePlayer?: (playerId: string, updates: Partial<Omit<Player, 'id'>>) => Promise<void>;
  onRemovePlayer: (playerId: string) => void;
  /** Resolves `false` when the player was not added. */
  onAddPlayer: (playerData: { name: string; jerseyNumber: string; notes: string; nickname: string }) => void | boolean | Promise<void | boolean>;
  isRosterUpdating?: boolean;
  rosterError?: string | null;
  /** The players are still being read / could not be read: then the list is unknown, not empty. */
  isRosterLoading?: boolean;
  rosterLoadFailed?: boolean;
  onOpenPlayerStats: (playerId: string) => void;
  /** Ulkoiset pelit for this player (phase 3 entry point). */
  onOpenExternalGames?: (playerId: string) => void;
}

const RosterSettingsModal: React.FC<RosterSettingsModalProps> = ({
  isOpen,
  onClose,
  onUpdatePlayer,
  availablePlayers,
  onRenamePlayer, // Legacy - kept for backward compatibility
  onSetJerseyNumber, // Legacy - kept for backward compatibility
  onSetPlayerNotes, // Legacy - kept for backward compatibility
  onRemovePlayer,
  onAddPlayer,
  isRosterUpdating,
  rosterError,
  isRosterLoading = false,
  rosterLoadFailed = false,
  onOpenPlayerStats,
  onOpenExternalGames,
}) => {
  const { t } = useTranslation();
  const headerCollapse = useCollapsingHeader();
  // Legacy props kept for backward compatibility
  void onRenamePlayer;
  void onSetJerseyNumber;
  void onSetPlayerNotes;

  // Premium limit check for player creation
  // Archived players have left the squad: they do not count toward the player limit.
  const { checkAndPrompt: checkPlayerLimitAndPrompt } = useResourceLimit('player', availablePlayers.filter((p) => !p.archived).length);

  const [createPlayerModalOpen, setCreatePlayerModalOpen] = useState(false);
  // Set for a moment after a player form closes - see handleEditPlayer.
  const rowTapsBlockedRef = useRef(false);
  const rowTapsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const blockRowTapsBriefly = () => {
    rowTapsBlockedRef.current = true;
    if (rowTapsTimerRef.current) clearTimeout(rowTapsTimerRef.current);
    rowTapsTimerRef.current = setTimeout(() => {
      rowTapsBlockedRef.current = false;
      rowTapsTimerRef.current = null;
    }, CHILD_FORM_TAP_GUARD_MS);
  };
  useEffect(() => () => {
    if (rowTapsTimerRef.current) clearTimeout(rowTapsTimerRef.current);
  }, []);
  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(null);

  const [searchText, setSearchText] = useState('');
  // Archived players (arkistoidut) are hidden by default; the toggle under the list shows them.
  // Remembered on this device (review 7.L10).
  const [showArchived, setShowArchived] = useRememberedListSetting('roster.showArchived', false, isBoolean);
  const archivedCount = useMemo(() => availablePlayers.filter((p) => p.archived).length, [availablePlayers]);
  const [sortBy, setSortBy] = useRememberedListSetting<'lastName' | 'creationNewest' | 'creationOldest'>(
    'roster.sort',
    'lastName',
    isOneOf<'lastName' | 'creationNewest' | 'creationOldest'>('lastName', 'creationNewest', 'creationOldest'),
  );

  // State for the actions menu
  const [actionsMenuPlayerId, setActionsMenuPlayerId] = useState<string | null>(null);
  const actionsMenuRef = useRef<HTMLDivElement>(null); // Ref for click outside
  const [menuPositions, setMenuPositions] = useState<Record<string, boolean>>({});
  const { calculatePosition } = useDropdownPosition();

  // Confirmation modal state
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [playerToDelete, setPlayerToDelete] = useState<{ id: string; name: string } | null>(null);

  // Close editing mode when modal closes
  React.useLayoutEffect(() => {
    if (!isOpen) {
      setCreatePlayerModalOpen(false);
      setSelectedPlayerId(null);
    }
  }, [isOpen]);

  // Effect to close actions menu on click outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (actionsMenuRef.current && !actionsMenuRef.current.contains(event.target as Node)) {
        setActionsMenuPlayerId(null); // Close menu if click is outside
      }
    };

    if (actionsMenuPlayerId) { // Only add listener when a menu is open
      document.addEventListener('mousedown', handleClickOutside);
    } else {
      document.removeEventListener('mousedown', handleClickOutside);
    }

    // Cleanup listener on component unmount or when menu closes
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [actionsMenuPlayerId]); // Re-run when the open menu changes

  const handleEditPlayer = (playerId: string) => {
    // The second tap of a double tap on the form's button lands on the row that
    // was under it once the form closes (review 7.11): ignore row taps briefly.
    if (rowTapsBlockedRef.current) return;
    setSelectedPlayerId(playerId);
    setActionsMenuPlayerId(null);
  };

  const handleSearchChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setSearchText(e.target.value);
  };

  const handleActionsMenuToggle = (e: React.MouseEvent<HTMLButtonElement>, playerId: string) => {
    e.stopPropagation();
    const shouldOpenUpward = calculatePosition(e.currentTarget);
    setMenuPositions(prev => ({ ...prev, [playerId]: shouldOpenUpward }));
    setActionsMenuPlayerId(actionsMenuPlayerId === playerId ? null : playerId);
  };

  const handleDeleteConfirmed = () => {
    if (playerToDelete) {
      onRemovePlayer(playerToDelete.id);
    }
    setShowDeleteConfirm(false);
    setPlayerToDelete(null);
  };

  const handleAddPlayer = () => {
    // Check premium limit before allowing player creation
    if (!checkPlayerLimitAndPrompt()) {
      return; // Upgrade prompt shown, don't open create modal
    }
    setCreatePlayerModalOpen(true);
  };

  // Memoized sorted and filtered players to prevent recalculation on every render
  const filteredPlayers = useMemo(() => {
    // Sort players based on selected sort option
    const listed = showArchived ? availablePlayers : availablePlayers.filter((p) => !p.archived);
    // Last name is the app's one player order (review 7.L5): the shared helper, with
    // its full-name tie-break and Finnish collation, rather than a local copy.
    const sorted = sortBy === 'lastName' ? sortPlayersByLastName(listed) : [...listed].sort((a, b) => {
      switch (sortBy) {
        case 'creationNewest': {
          const timeA = extractTimestampFromId(a.id);
          const timeB = extractTimestampFromId(b.id);
          return timeB - timeA;
        }
        case 'creationOldest': {
          const timeA = extractTimestampFromId(a.id);
          const timeB = extractTimestampFromId(b.id);
          return timeA - timeB;
        }
        default:
          return 0;
      }
    });

    // The app's one search (review 7.L6): name, nickname and shirt number - the
    // number was not searchable.
    return sorted.filter(p => matchesSearch(searchText, playerSearchFields(p)));
  }, [availablePlayers, sortBy, searchText, showArchived]);

  useEscapeToClose(isOpen, onClose, !showDeleteConfirm);


  if (!isOpen) return null;

  const listUnknown = availablePlayers.length === 0 && (isRosterLoading || rosterLoadFailed);
  // Nobody added yet: the add button is in the empty card, and there is nothing to search or sort.
  const nobodyYet = availablePlayers.length === 0 && !listUnknown;

  return (
    <div className={`${MODAL_BACKDROP} ${Z_LAYER.modal}`} role="dialog" aria-modal="true" aria-label={t('rosterSettings.title', 'Roster Settings')}>
      <div className={`${modalContainerStyle} relative overflow-hidden h-full w-full flex flex-col`}>
        {/* Content wrapper */}
        <div className="relative z-10 flex flex-col min-h-0 flex-1">
          {/* Modal-chrome slimming: X-header replaces the header + the
              close-only footer; the Add Player button collapses on scroll. */}
          <CollapsibleModalHeader
            title={t('rosterSettingsModal.title', 'All Players')}
            onClose={onClose}
            closeLabel={t('common.doneButton', 'Done')}
            collapse={headerCollapse}
          >
            {!nobodyYet && <div className="px-4 pt-2 pb-4">
              <button
                onClick={handleAddPlayer}
                data-testid="tour-add-player"
                className={`${primaryButtonStyle} w-full min-h-[52px]`}
                disabled={isRosterUpdating}
              >
                <HiOutlinePlus className="w-5 h-5" aria-hidden="true" />
                {t('rosterSettingsModal.addPlayerButton', 'Add Player')}
              </button>
            </div>}
          </CollapsibleModalHeader>

          {/* Scrollable Content Area */}
          <div className="flex-1 overflow-y-auto min-h-0 px-4 pt-3 pb-6" onScroll={headerCollapse.onScroll}>
            {availablePlayers.length > 0 && <div className="mb-3 flex items-center gap-2.5">
              <div className="relative flex-1 min-w-0">
                <HiOutlineMagnifyingGlass className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 w-5 h-5 text-ink-3" aria-hidden="true" />
                <input
                  type="text"
                  placeholder={t('rosterSettingsModal.searchPlaceholder', 'Search players...')}
                  value={searchText}
                  onChange={handleSearchChange}
                  autoComplete="off"
                  aria-label={t('rosterSettingsModal.searchPlaceholder', 'Search players...')}
                  className={searchInputStyle}
                />
              </div>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                className={`${selectStyle} w-auto! flex-shrink-0`}
                aria-label={t('rosterSettingsModal.sortBy', 'Sort by')}
              >
                <option value="lastName">{t('rosterSettingsModal.sortByLastName', 'Last Name')}</option>
                <option value="creationNewest">{t('rosterSettingsModal.sortByNewest', 'Newest')}</option>
                <option value="creationOldest">{t('rosterSettingsModal.sortByOldest', 'Oldest')}</option>
              </select>
            </div>}

            {/* Player List: one grouped surface, rows split by inset dividers */}
            {/* Say why the list is empty (review 7.L7) - it was a blank card. */}
            {listUnknown ? (
              rosterLoadFailed ? (
                <FailedCard
                  title={t('rosterSettingsModal.loadFailed', 'Could not load the players')}
                  body={t('common.tryAgainLater', 'Try again in a moment.')}
                  testId="roster-load-error"
                />
              ) : (
                <p className={`${subtextStyle} px-1 py-2`} role="status">{t('common.loading', 'Loading...')}</p>
              )
            ) : nobodyYet ? (
              <EmptyCard
                icon={HiOutlineUsers}
                title={t('rosterSettingsModal.noPlayersYet', 'No players yet')}
                body={t('rosterSettingsModal.noPlayersHint', 'Once the players are added, you can pick them for games.')}
                action={{
                  label: t('rosterSettingsModal.addPlayerButton', 'Add Player'),
                  onClick: handleAddPlayer,
                  icon: HiOutlinePlus,
                  disabled: isRosterUpdating,
                  testId: 'tour-add-player',
                }}
                testId="roster-empty"
              />
            ) : filteredPlayers.length === 0 && (
              searchText.trim() ? (
                <EmptyCard
                  quiet
                  title={t('rosterSettingsModal.noSearchResults', 'No player matches "{{search}}".', { search: searchText.trim() })}
                  action={{ label: t('common.clearSearch', 'Clear search'), onClick: () => setSearchText('') }}
                  testId="roster-empty"
                />
              ) : (
                // Not "none yet": they are archived, and "Näytä arkistoidut" is right below.
                <EmptyCard quiet title={t('common.allArchived', 'Everything here is archived.')} testId="roster-empty" />
              )
            )}
            {filteredPlayers.length > 0 && (
              <div className={groupedListStyle}>
                {filteredPlayers.map((player) => (
                  <div
                    key={player.id}
                    className={`${listRowStyle} cursor-pointer transition-colors hover:bg-white/[0.03] ${player.archived ? 'opacity-60' : ''}`}
                    onClick={() => handleEditPlayer(player.id)}
                  >
                    <div className="flex-1 min-w-0 flex items-center gap-2">
                      {/* Shirt number column; blank (but kept) when the player has none, so names line up. */}
                      <span
                        className="w-8 flex-shrink-0 text-right font-display text-[15px] font-bold tabular-nums text-ink-3"
                        data-testid="roster-player-number"
                      >
                        {player.jerseyNumber?.trim() ?? ''}
                      </span>
                      <span
                        className="truncate text-base font-semibold text-ink"
                        title={player.name}
                      >
                        {player.name}{player.nickname && player.nickname.trim().toLowerCase() !== player.name.trim().split(/\s+/)[0].toLowerCase() ? <span className="ml-2 text-sm font-normal text-ink-3">{player.nickname}</span> : ''}
                      </span>
                      {player.archived && (
                        <span className={`${badgeArchivedStyle} flex-shrink-0`}>
                          {t('rosterSettingsModal.archivedBadge', 'archived')}
                        </span>
                      )}
                    </div>
                    <div className="relative flex-shrink-0" ref={actionsMenuPlayerId === player.id ? actionsMenuRef : null}>
                      <button
                        onClick={(e) => handleActionsMenuToggle(e, player.id)}
                        className={iconButtonEditStyle}
                        title={t('common.actions', 'Actions')}
                        aria-label={t('common.actions', 'Actions')}
                        disabled={isRosterUpdating}
                      >
                        <HiOutlineEllipsisVertical className="w-5 h-5" />
                      </button>
                      {actionsMenuPlayerId === player.id && (
                        <div className={`${popoverMenuStyle} ${menuPositions[player.id] ? 'bottom-full mb-1' : 'top-full mt-1'}`}>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenPlayerStats(player.id);
                              setActionsMenuPlayerId(null);
                            }}
                            className={popoverItemStyle}
                          >
                            <HiOutlineChartBar className="w-4 h-4" />
                            {t('common.stats', 'Stats')}
                          </button>
                          {onOpenExternalGames && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenExternalGames(player.id);
                                setActionsMenuPlayerId(null);
                              }}
                              className={popoverItemStyle}
                            >
                              <HiOutlineGlobeAlt className="w-4 h-4" />
                              {t('playerStats.addToStats', 'Add to stats')}
                            </button>
                          )}
                          {onUpdatePlayer && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setActionsMenuPlayerId(null);
                                // Archive keeps every game, stat and export; it only stops
                                // offering the player for new games, teams and plans.
                                void onUpdatePlayer(player.id, { archived: !player.archived });
                              }}
                              className={popoverItemStyle}
                            >
                              {player.archived
                                ? <><HiOutlineArrowUturnLeft className="w-4 h-4" />{t('rosterSettingsModal.restorePlayer', 'Restore')}</>
                                : <><HiOutlineArchiveBox className="w-4 h-4" />{t('rosterSettingsModal.archivePlayer', 'Archive')}</>}
                            </button>
                          )}
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setPlayerToDelete({ id: player.id, name: player.name });
                              setShowDeleteConfirm(true);
                              setActionsMenuPlayerId(null);
                            }}
                            className={`${popoverItemStyle} text-red-400! hover:bg-red-500/10!`}
                          >
                            <HiOutlineTrash className="w-4 h-4" />
                            {t('common.delete', 'Delete')}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
            {archivedCount > 0 && (
              <button
                type="button"
                onClick={() => setShowArchived((v) => !v)}
                data-testid="roster-toggle-archived"
                className={`${linkStyle} w-full mt-3 min-h-11 font-ui text-sm`}
              >
                {showArchived
                  ? t('rosterSettingsModal.hideArchived', 'Hide archived players')
                  : t('rosterSettingsModal.showArchived', 'Show archived players ({{count}})', { count: archivedCount })}
              </button>
            )}
            {rosterError && <div className="mt-3 font-ui text-sm text-red-400">{rosterError}</div>}
          </div>

        </div>
      </div>

      {/* Confirmation Modal */}
      <ConfirmationModal
        isOpen={showDeleteConfirm}
        title={t('rosterSettingsModal.confirmDeletePlayerTitle', 'Remove Player')}
        message={t('rosterSettingsModal.confirmDeletePlayer', 'Remove this player from the club roster and every team? Past games keep the player in their statistics.')}
        // The name only: the (translated) message above says what happens.
        warningMessage={<strong>{playerToDelete?.name || ''}</strong>}
        warningTone="note"
        onConfirm={handleDeleteConfirmed}
        onCancel={() => {
          setShowDeleteConfirm(false);
          setPlayerToDelete(null);
        }}
        confirmLabel={t('common.remove', 'Remove')}
        variant="danger"
      />

      {/* Player Create Modal */}
      <PlayerDetailsModal
        isOpen={createPlayerModalOpen}
        onClose={() => {
          blockRowTapsBriefly();
          setCreatePlayerModalOpen(false);
        }}
        mode="create"
        players={availablePlayers}
        onAddPlayer={onAddPlayer}
        isRosterUpdating={isRosterUpdating}
      />

      {/* Player Edit Modal */}
      <PlayerDetailsModal
        isOpen={selectedPlayerId !== null}
        onClose={() => {
          blockRowTapsBriefly();
          setSelectedPlayerId(null);
        }}
        mode="edit"
        player={availablePlayers.find(p => p.id === selectedPlayerId) || null}
        players={availablePlayers}
        onUpdatePlayer={onUpdatePlayer}
        isRosterUpdating={isRosterUpdating}
      />
    </div>
  );
};

export default RosterSettingsModal;
