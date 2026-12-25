'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CollapsibleModalHeader, modalContainerStyle } from '@/styles/modalStyles';
import { APP_VERSION } from '@/config/constants';
import { MODAL_BACKDROP, Z_LAYER } from '@/styles/modalStyles';
import { useAppLayout } from '@/hooks/useAppLayout';
import { useLabsEnabled } from '@/utils/labs';
import {
  HiOutlineSquares2X2,
  HiOutlinePlusCircle,
  HiOutlineClipboard,
  HiBars3,
  HiOutlineTrash,
  HiOutlineBackspace,
  HiOutlineArrowUturnLeft,
  HiOutlineArrowUturnRight,
  HiOutlineXMark,
  HiOutlineChevronDown,
  HiOutlinePlayCircle,
} from 'react-icons/hi2';
import { featureVideo, type FeatureVideoId } from '@/config/featureVideos';
import VideoPlayerSheet from '@/components/VideoPlayerSheet';

/** A section the guide can be opened at (expanded and scrolled to the top). */
export type GuideSectionId = 'drawDrill';

interface InstructionsModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Opened at this section (the drill editor's "?" and "Näin piirrät", owner 2026-12-13). */
  section?: GuideSectionId;
  /** The layer class (z-index): over the drill editor's full screen the guide sits higher than a modal. */
  layerClass?: string;
  /**
   * The editor that opened the guide: 'concept' = Pelikirja's steps editor, where "+" carries the
   * arrows' moves out (its own Vaiheet line); else the drill editor.
   */
  drawMode?: 'drill' | 'concept';
}

/**
 * "How it works" guide, rebuilt for the two-level app structure:
 *  - Home (the club hub) with its four tabs + gear, and
 *  - Match Mode (the field) with its tools.
 * Opened from the Home gear sheet. The old version described a single-screen
 * "open the Menu" layout that the two-level restructure replaced.
 */
/**
 * One guide section: the title is a full-width row that expands the section's
 * content on tap, so the whole guide reads as a short list of titles first.
 */
const GuideSection: React.FC<{ title: string; children: React.ReactNode; badge?: string; initiallyOpen?: boolean; testId?: string }> = ({
  title,
  children,
  badge,
  initiallyOpen = false,
  testId,
}) => {
  const [open, setOpen] = useState(initiallyOpen);
  const panelId = useId();
  const ref = useRef<HTMLElement>(null);
  // Opened at this section: it is scrolled to the top of the guide.
  useEffect(() => {
    if (initiallyOpen) ref.current?.scrollIntoView?.({ block: 'start' });
  }, [initiallyOpen]);
  return (
    <section ref={ref} className="s1-list scroll-mt-2" data-testid={testId} data-open={open ? 'true' : undefined}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={panelId}
        className="w-full min-h-14 flex items-center justify-between gap-3 px-[18px] py-3 text-left font-ui text-base font-semibold text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-action rounded-[22px]"
      >
        <span className="flex min-w-0 items-center gap-2">
          <span className="min-w-0">{title}</span>
          {badge && <span className="shrink-0 rounded-lg bg-action px-1.5 py-0.5 text-[11px] font-bold leading-none text-on-action">{badge}</span>}
        </span>
        <HiOutlineChevronDown
          aria-hidden="true"
          className={`w-5 h-5 shrink-0 text-ink-3 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {open && (
        <div id={panelId} className="px-[18px] pb-4 pt-1 space-y-3 border-t border-hairline">
          {children}
        </div>
      )}
    </section>
  );
};

/** "Draw a drill": the key, the bold lead-in and the line (English fallbacks; the Finnish is in the locale). */
const DRAW_LINES: ReadonlyArray<readonly [string, string, string]> = [
  ['add', 'Add:', 'pick a mark in the bottom panel and tap the pitch. The mark stays picked, so six players take six taps.'],
  ['select', 'Select:', 'tap a mark on the pitch. In the bottom panel you can change its size, turn it, copy it or delete it.'],
  ['move', 'Move:', 'press a mark and drag. With an arrow tool on, move a player with Select, or hold it first. Tap the empty pitch to clear the selection.'],
  ['guides', 'Guides:', 'drag a mark level with another mark or the middle of the pitch, and it clicks into line along a dashed guide. It also clicks into even gaps with the marks in its row, and orange bars show the equal gaps. Change it under Snap in the ⋯ menu.'],
  ['area', 'Area:', 'tap the pitch or drag to draw an area. Select an area and drag a corner or an edge; the opposite side stays put. The edge clicks onto another area\'s edge or a pitch line, and the size shows in metres.'],
  ['gridSize', 'Grid size:', 'with the Grid area, pick a ready size or your own in metres from the ⋯ menu. The grid changes shape and the marks keep their places. The metres shown come from this size.'],
  ['courtSize', 'Futsal court size:', 'on the futsal court or half court, pick the court\'s size in the ⋯ menu: 38 × 25 m, 40 × 20 m, 40 × 25 m, a small hall 30 × 15 m or your own. Your own size stays within the rules: length 25–42 m, width 16–25 m. The lines keep their real sizes and the court round them changes.'],
  ['piece', 'Part of the pitch:', 'with a Quarter or an Eighth, tap on the small pitch in the ⋯ menu where on the pitch the drill is. A quarter\'s picture always has the goal end at the top and an eighth\'s on the right. The marks keep their places.'],
  ['goal', 'Goals:', 'add or drag a goal near a line and it sits on the line, the net facing out. Pick its size in the panel: 8v8, small or full-size.'],
  ['gate', 'Gate:', 'two cones as one mark. Select the gate and drag its cone to change the width, shown in metres. In the equipment list a gate counts as two cones.'],
  ['several', 'Several at once:', 'long-press a mark, then tap the others. With the Select tool you can also drag over several marks.'],
  ['lock', 'Lock:', 'select a mark or an area and tap Lock. A locked mark stays put, and you can add and draw on top of it. To unlock it, select it with the Select tool and tap Lock again.'],
  ['order', 'Front and back:', 'when marks overlap, select one and bring it to the front or send it to the back. Areas always stay under the players and equipment.'],
  ['arrow', 'Arrow:', 'drag from a player or the ball and the arrow starts there. You can also tap both ends. At a player the arrow sticks to the player. The length shows in metres while you draw or shape the arrow.'],
  ['bend', 'Bend:', 'select an arrow and drag its line. A double tap on the bend removes it.'],
  ['pen', 'Pen:', 'draw with a finger. Pick the colour and the line width in the bottom panel.'],
  ['zoom', 'Zoom', 'with two fingers. A double tap shows the whole picture again.'],
  ['phases', 'Phases:', '+ adds a phase with the players where they stand. Move them, and ▶ shows the movement.'],
  ['phaseMenu', 'Phase menu:', 'tap the orange number to duplicate the phase with its arrows, move it or delete it.'],
  ['look', 'Size and lines:', 'the button in the bottom panel makes the marks smaller or larger and can show only the pitch\'s bounds or faint lines.'],
  ['more', 'Pitch, snap and colours', 'are in the ⋯ menu. ↶ undoes the last change.'],
];

/** The steps editor's own Vaiheet line: there "+" moves the players and the ball to their arrows' ends. */
const DRAW_PHASES_CONCEPT = 'tap + for the next phase: the players and the ball have already moved to the tips of their arrows. ▶ shows the moves.';

const InstructionsModal: React.FC<InstructionsModalProps> = ({ isOpen, onClose, section, layerClass, drawMode = 'drill' }) => {
  const { t, i18n } = useTranslation();
  // Basic layout has no tabs: describe its short Home instead (R8). Unknown
  // (loading) is treated as full, matching the app's default.
  const isBasic = useAppLayout() === 'basic';
  // Dictating the report and AI drafts are experimental (labs switch); plain
  // voice notes are for everyone, so only the report line depends on it.
  const labsEnabled = useLabsEnabled();
  // A video plays over the guide (r33 T10); closing it returns to the same spot.
  const [playing, setPlaying] = useState<FeatureVideoId | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const list = 'font-ui text-[15px] leading-6 text-ink-2 space-y-2 list-disc pl-5 marker:text-ink-3';

  return (
    <div className={`${MODAL_BACKDROP} ${layerClass ?? Z_LAYER.modal}`} role="dialog" aria-modal="true" aria-label={t('instructionsModal.title')} data-testid="instructions-modal">
      <div className={`${modalContainerStyle} h-full w-full relative`}>
        <CollapsibleModalHeader
          title={t('instructionsModal.title')}
          onClose={onClose}
          closeLabel={t('common.doneButton', 'Done')}
        />

        {playing && <VideoPlayerSheet id={playing} onClose={() => setPlaying(null)} />}
        <div className="flex-1 overflow-y-auto min-h-0 px-4 pt-2 pb-8 space-y-3 font-ui">
          {/* === VIDEOS (r28 O2, owner option B): first, closed like the rest; they play in the app (r33 T10). === */}
          <GuideSection title={t('appGuide.videosTitle', 'Videos')} testId="guide-videos">
            <ul className="-mx-2 -my-1">
              {([
                ['ottelupaiva', t('appGuide.matchDayTitle', 'Match day')],
                ['treenit', t('appGuide.trainingTitle', 'Training')],
                ['drawDrill', t('appGuide.drawTitle', 'Draw a drill')],
              ] as [FeatureVideoId, string][]).map(([id, name], i) => {
                const video = featureVideo(id, i18n?.language);
                return (
                  <li key={id} className={i ? 'border-t border-hairline' : undefined}>
                    <a
                      href={video.url}
                      onClick={(e) => {
                        e.preventDefault();
                        setPlaying(id);
                      }}
                      className="flex min-h-14 items-center gap-3.5 rounded-xl px-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-action"
                      data-testid={`guide-video-${id}`}
                    >
                      <HiOutlinePlayCircle aria-hidden="true" className="h-[26px] w-[26px] flex-shrink-0 text-action" />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="text-base font-semibold text-ink">{name}</span>
                        <span className="text-[13px] text-ink-3">{t('appGuide.videoSub', 'Video · {{length}}', { length: video.length })}</span>
                      </span>
                    </a>
                  </li>
                );
              })}
            </ul>
          </GuideSection>

          {/* === HOME: the club hub === */}
          <GuideSection title={t('appGuide.homeTitle', 'Home — your club hub')}>
            {isBasic ? (
              <>
                <p className="font-ui text-[15px] leading-snug text-ink-2">{t('appGuide.homeBasicIntro', 'Home in the Basic view is short: you see the next game and can start it. A match opens on its own field.')}</p>
                <div>
                  <ul className={list}>
                    <li>{t('appGuide.homeBasicNextGame', 'Next game card: the date, opponent and plan. Tap "Start match" on game day or "Mark absences" before it; "Show plan" opens the plan.')}</li>
                    <li>{t('appGuide.homeBasicNewGame', 'New game: pick a date and an opponent and you get a ready plan.')}</li>
                    <li>{t('appGuide.homeBasicTeam', 'Team row: opens the player list where you edit names, numbers and the keeper, and add or remove players.')}</li>
                    <li>{t('appGuide.homeBasicTraining', 'Training row: opens the training planner - practice sessions, drills and the calendar.')}</li>
                    <li>{t('appGuide.homeBasicAll', 'All features: shows what the Full view adds and switches to it. You can switch back in Settings.')}</li>
                    <li>{t('appGuide.homeGearBasic', 'The gear icon (top-right): settings (including Basic view/Full view), backups, your account and this guide.')}</li>
                {/* The one behaviour in the app that changes what a coach
                    typed. Unexplained it looks like a bug, so it is explained
                    here rather than left to be discovered. */}
                <li>{t('appGuide.opponentNames', 'Opponent names: type a team you have played before and the field settles on the spelling you already used, so one team stays one team in your statistics. If that earlier spelling is the wrong one, choose "use mine instead" and it is corrected in every past game too.')}</li>
                  </ul>
                </div>
              </>
            ) : (
              <>
            <p className="font-ui text-[15px] leading-snug text-ink-2">{t('appGuide.homeIntro', 'The Home screen has five tabs plus the gear menu. Everything about your club lives here; a match opens on its own field.')}</p>
            <div>
              <ul className={list}>
                <li>{t('appGuide.homeGamesTab', 'Games: your landing view with a summary of your league and recent games — start a new match, continue where you left off, open saved games and the match planner.')}</li>
                <li>{t('appGuide.homeTrainingTab', 'Training: Sessions and Drills at the top. Sessions shows your practice sessions as a calendar or list; Drills has your own drills and the starter drills.')}</li>
                <li>{t('appGuide.homeTeamTab', 'Club: your players, teams, staff, the warmup plan, the rules for your age group and coaching materials.')}</li>
                <li>{t('appGuide.homeCompetitionsTab', 'Competitions: set up leagues and tournaments to group your games.')}</li>
                <li>{t('appGuide.homeStatsTab', 'Stats: league, tournament, overall and player statistics (available once you\'ve played a game).')}</li>
                <li>{t('appGuide.homeGear', 'The gear icon (top-right): settings, backups, your account and this guide.')}</li>
                {/* The one behaviour in the app that changes what a coach
                    typed. Unexplained it looks like a bug, so it is explained
                    here rather than left to be discovered. */}
                <li>{t('appGuide.opponentNames', 'Opponent names: type a team you have played before and the field settles on the spelling you already used, so one team stays one team in your statistics. If that earlier spelling is the wrong one, choose "use mine instead" and it is corrected in every past game too.')}</li>
                <li>{t('appGuide.externalGames', "Added stats: a game not recorded in the app as a match can be added to a player's stats from the Add to player stats row on the Stats tab or from the player's menu on the Club tab. Positions, sport and gender place it in the right stats.")}</li>
              </ul>
            </div>
              </>
            )}
          </GuideSection>

          {/* === TREENIT (released to everyone 2026-12-09) === */}
          <GuideSection title={t('appGuide.trainingTitle', 'Training')}>
            <div>
              <ul className={list}>
                <li>{t('appGuide.trainingNew', 'Sessions: "New practice session" starts blank or from a theme - from a theme, we suggest drills that suit it. Date, time and place; "Practice time repeats weekly" saves a practice slot.')}</li>
                <li>{t('appGuide.trainingDrills', 'Drills: your own drills with a picture of the pitch, key points and themes, and the starter drills - "Copy to my drills" makes an editable copy. "New drill" adds your own.')}</li>
                <li>{t('appGuide.trainingSport', 'Sport: pick football or futsal for a drill or a practice. In Drills and when you add a drill to a practice, the Sport buttons show the drills of one sport.')}</li>
                <li>{t('appGuide.trainingCard', 'On the pitch: open the practice session to see the schedule, the drill on now with its picture, and a timer. It works without a connection.')}</li>
                <li>{t('appGuide.trainingAttendance', 'Attendance (optional, in Training settings): only present or absent is stored for a player.')}</li>
                <li>{t('appGuide.trainingShare', 'Share: share a practice session as a PDF or images.')}</li>
              </ul>
            </div>
          </GuideSection>

          {/* === DRAW A DRILL (the drill editor; owner-approved r9 2026-12-13) === */}
          <GuideSection title={t('appGuide.drawTitle', 'Draw a drill')} badge={t('appGuide.newBadge', 'New')} initiallyOpen={section === 'drawDrill'} testId="guide-draw-drill">
            <ul className={list}>
              {DRAW_LINES.map(([key, label, text]) => (
                <li key={key} data-testid={`guide-draw-${key}`}>
                  <span className="font-semibold text-ink">{t(`appGuide.draw.${key}Label`, label)}</span>{' '}
                  {key === 'phases' && drawMode === 'concept'
                    ? t('appGuide.draw.phasesConcept', DRAW_PHASES_CONCEPT)
                    : t(`appGuide.draw.${key}`, text)}
                </li>
              ))}
            </ul>
          </GuideSection>

          {/* === PLAN === */}
          <GuideSection title={t('firstGameGuide.planTitle', 'Plan the game')}>
            <div>
              <ul className={list}>
                <li>{t('firstGameGuide.planPlanner', 'The match planner makes a plan for who plays when, from your squad. Open it from the next-game card on Home. Tap two players to swap them.')}</li>
                <li>{t('firstGameGuide.planAttendance', 'Who is here? Before kick-off, tap the players who are absent - the plan is re-made without them.')}</li>
              </ul>
            </div>
          </GuideSection>

          {/* === MATCH MODE: the field === */}
          <GuideSection title={t('firstGameGuide.fieldTitle', 'The match view')}>
            <div>
              <ul className={list}>
                <li>{t('firstGameGuide.fieldLayout', 'The score row and the player bar are above the pitch, the control bar below it.')}</li>
                <li>{t('firstGameGuide.fieldPlace', 'Place a player: tap them in the player bar, then tap the pitch. Bench players show as outlined discs.')}</li>
                <li>{t('firstGameGuide.doubleTapRemove', 'Double-tap a player on the pitch to remove them')}</li>
                <li>{t('firstGameGuide.goalieInstructions', 'Set goalies by tapping a player disc in the player bar')}</li>
                <li>
                  <span className="text-ink">{t('firstGameGuide.fieldButtons', 'The control bar has five buttons: field tools, tactics board, the clock in the middle, reset field and the menu.')}</span>
                  <HiOutlineSquares2X2 aria-hidden className="inline-block align-[-2px] ml-2 text-ink-2" size={18} />
                  <HiOutlineClipboard aria-hidden className="inline-block align-[-2px] ml-1 text-ink-2" size={18} />
                  <HiOutlineTrash aria-hidden className="inline-block align-[-2px] ml-1 text-ink-2" size={18} />
                  <HiBars3 aria-hidden className="inline-block align-[-2px] ml-1 text-ink-2" size={18} />
                </li>
              </ul>
            </div>
          </GuideSection>

          <GuideSection title={t('firstGameGuide.clockTitle', 'Clock and goals')}>
            <div>
              <ul className={list}>
                <li>{t('firstGameGuide.clockNext', 'Tap the clock to open the large clock. The next planned change is shown there as a block.')}</li>
                <li>{t('firstGameGuide.clockGoal', 'Our goal: tap "Goal for us". The goal is logged and the score moves at once. Then pick the scorer from "Who scored?" (all squad players) or tap "Skip".')}</li>
                <li>{t('firstGameGuide.clockOpponent', 'Opponent goal: tap "Opponent +1".')}</li>
                <li>{t('firstGameGuide.clockReset', 'A game without a plan shows the sub timer on the large clock. In the Full view, "Reset sub timer" restarts it. The "Show sub timer" switch in the info-line menu shows it with a plan too.')}</li>
                <li>{t('firstGameGuide.dictationTip', 'Hold the microphone button on the large clock to dictate a voice note - it stays on your phone.')}</li>
              </ul>
            </div>
          </GuideSection>

          <GuideSection title={t('firstGameGuide.finishTitle', 'Finishing the match')}>
            <div>
              <ul className={list}>
                <li>{t('firstGameGuide.finishStart', 'At full time tap "Finish this game".')}</li>
                <li>{t('firstGameGuide.finishSheet', 'Match sheet: every match detail in one place when you fill in the match sheet, for example in Taso.')}</li>
                <li>
                  {labsEnabled
                    ? t('firstGameGuide.finishReport', 'Match report: your own text - write it, dictate it or make an AI draft. "Share match report" sends it on.')
                    : t('firstGameGuide.finishReportTyped', 'Match report: your own text - write it in the report field. "Share match report" sends it on.')}
                </li>
              </ul>
            </div>
          </GuideSection>

          <GuideSection title={t('firstGameGuide.drawingTools', 'Drawing & Tactical Tools')}>
            <p className="font-ui text-[15px] leading-snug text-ink-2">{t('firstGameGuide.drawingToolsNote', 'After clicking Tactics Board, you can:')}</p>
            <div>
              <ul className={list}>
                <li>
                  <span className="text-ink">{t('firstGameGuide.undoRedoTip', 'Undo/Redo actions:')}</span>
                  <span className="inline-flex items-center ml-2 gap-1 align-[-2px]">
                    <HiOutlineArrowUturnLeft aria-hidden className="text-ink-2" size={16} />
                    <HiOutlineArrowUturnRight aria-hidden className="text-ink-2" size={16} />
                  </span>
                </li>
                <li>
                  <span className="text-ink">{t('firstGameGuide.addHomeDiscTip', 'Add home disc (tactics mode):')}</span>
                  <HiOutlinePlusCircle aria-hidden className="inline-block align-[-2px] ml-2 text-ink-2" size={18} />
                </li>
                <li>
                  <span className="text-ink">{t('firstGameGuide.addOpponentTip', 'Add opponents/discs:')}</span>
                  <HiOutlinePlusCircle aria-hidden className="inline-block align-[-2px] ml-2 text-ink-2" size={18} />
                </li>
                <li>{t('firstGameGuide.drawLinesTip', 'Draw lines and arrows with your finger')}</li>
                <li>
                  <span className="text-ink">{t('firstGameGuide.clearDrawingsTip', 'Clear drawings:')}</span>
                  <HiOutlineBackspace aria-hidden className="inline-block align-[-2px] ml-2 text-ink-2" size={18} />
                </li>
                <li>
                  <span className="text-ink">{t('firstGameGuide.closeToolsTip', 'Exit tools:')}</span>
                  <HiOutlineXMark aria-hidden className="inline-block align-[-2px] ml-2 text-ink-2" size={18} />
                </li>
              </ul>
            </div>
          </GuideSection>

          {/* === IN-MATCH MENU (slim - match-scope only) === */}
          <GuideSection title={t('appGuide.matchMenuTitle', 'The match menu')}>
            <p className="font-ui text-[15px] leading-snug text-ink-2">
              {t('appGuide.matchMenuNote', 'While in a match, the menu holds match-day actions:')}
              <HiBars3 aria-hidden className="inline-block align-[-2px] ml-2 text-ink-2" size={18} />
            </p>
            <div>
              <ul className={list}>
                <li>{t('firstGameGuide.gameSettingsTip', 'Edit match details')}</li>
                <li>{t('firstGameGuide.assessPlayersTip', 'Finish the game: match sheet, match report, positions played and stats')}</li>
                <li>{t('firstGameGuide.backHomeTip', 'Return to the Home screen (Koti) — the phone back button does the same')}</li>
              </ul>
            </div>
          </GuideSection>

          {/* Tips */}
          <GuideSection title={t('instructionsModal.tips.title')}>
            <div>
              <ul className={list}>
                <li>{t('instructionsModal.tips.tip1')}</li>
                {!isBasic && <li>{t('instructionsModal.tips.tip2')}</li>}
                <li>{t('instructionsModal.tips.tip3')}</li>
              </ul>
            </div>
          </GuideSection>

          <p className="text-sm text-ink-3 text-center pt-2">{APP_VERSION}</p>
        </div>
      </div>
    </div>
  );
};

export default InstructionsModal;
