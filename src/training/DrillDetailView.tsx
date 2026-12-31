'use client';

import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  HiArrowLeft,
  HiOutlineArrowsPointingOut,
  HiOutlineArrowTrendingDown,
  HiOutlineArrowTrendingUp,
  HiOutlineClock,
  HiOutlineDocumentDuplicate,
  HiOutlinePencilSquare,
  HiOutlineShare,
  HiOutlineStar,
  HiOutlineTag,
  HiOutlineTrash,
  HiOutlineUserGroup,
  HiPause,
  HiPlay,
  HiPlus,
  HiStar,
} from 'react-icons/hi2';
import { useToast } from '@/contexts/ToastProvider';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { focusTrapManager } from '@/hooks/useFocusTrap';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { Z_LAYER, primaryButtonStyle, secondaryButtonStyle, sectionLabelStyle } from '@/styles/modalStyles';
import { DiagramFullscreenViewer } from './DiagramFullscreen';
import { DisplayBoard, TrainingGrassBacking, usePhasePlayback } from './DrillDiagramBoard';
import { TextParagraphs, categoryLabel, drillAgeLabel, focusTagLabel } from './DrillEditor';
import { pointListLabel } from './pointLists';
import { displayAspect, emptyDiagram } from './diagram';
import { MagnetDisc, ObjectIcon } from './diagramShapes';
import { playerRangeText } from './drillLibraryLogic';
import { equipmentText, kindIconType, kindOfNoun, resolveEquipment, syncEquipment, type EquipmentKind } from './equipment';
import { canShareDrill, drillShareText, shareDrill } from './shareDrill';
import { useTrainingSentryArea } from './TrainingModal';
import { courtOf, pointListsOf, type Drill, type DrillDiagram } from './types';

/** The pause between two rounds of the picture's phases (it plays on a loop while the view is open). */
const PHASE_LOOP_PAUSE_MS = 1200;
/** The picture never takes more of the screen's height than this (a full pitch is tall). */
const HERO_MAX_VH = 0.58;

const OVER_BTN =
  'flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full bg-black/55 text-white shadow-lg backdrop-blur-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action';
const OVER_PILL =
  'flex h-9 items-center gap-1.5 rounded-full bg-black/65 px-3 text-[13px] font-bold leading-none text-white shadow-lg backdrop-blur-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action';

/**
 * The drill picture as the view's hero (r5 design 5): the whole width, its
 * phases playing on a loop (none under prefers-reduced-motion: the pill steps
 * instead), "▶ Vaihe 2/3" to pause / play and a round ⤢ button ("Koko näyttö") for
 * the large read-only view. A drill without a picture shows an empty pitch.
 */
function DrillHero({
  diagram,
  drill,
  onFullscreen,
  children,
}: {
  diagram: DrillDiagram;
  drill: Drill;
  onFullscreen: (() => void) | null;
  /** The buttons over the picture's top (back, star, share). */
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setRoom({ w: el.clientWidth, h: typeof window !== 'undefined' ? window.innerHeight : 0 });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const playback = usePhasePlayback(diagram);
  const { count, frame, playing, reduced, toggle, step, goTo } = playback;
  const [auto, setAuto] = useState(true);
  // The loop: a pause on the last frame, then from the first again.
  useEffect(() => {
    if (!auto || reduced || count < 2 || playing) return;
    const id = window.setTimeout(toggle, PHASE_LOOP_PAUSE_MS);
    return () => window.clearTimeout(id);
  }, [auto, reduced, count, playing, toggle]);

  const aspect = displayAspect(diagram);
  const width = room.w > 0 ? room.w : 360;
  const boxW = Math.floor(room.h > 0 ? Math.min(width, room.h * HERO_MAX_VH * aspect) : width);
  const onPill = () => {
    if (reduced) {
      if (frame >= count - 1) goTo(0);
      else step(1);
      return;
    }
    if (playing || auto) {
      setAuto(false);
      if (playing) toggle();
      return;
    }
    setAuto(true);
    toggle();
  };
  const running = !reduced && (playing || auto);

  return (
    <div ref={ref} className="relative w-full bg-carbon" data-testid="drill-detail-hero">
      {/* Match style: the grass runs on edge to edge behind a picture narrower than the screen. */}
      {room.w > 0 && boxW < room.w && <TrainingGrassBacking width={room.w} height={Math.ceil(boxW / aspect) + 2} court={courtOf(playback.diagram)} />}
      <div className="relative flex justify-center">
        <DisplayBoard
          diagram={playback.diagram}
          boxWidth={boxW}
          still
          runoff
          grass={room.w > 0 && boxW < room.w ? 'lines' : true}
          arrowOpacity={playback.arrowOpacity}
          ariaLabel={drill.name}
        />
      </div>
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-2 p-3 [&>*]:pointer-events-auto">{children}</div>
      {(count > 1 || onFullscreen) && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end gap-2 p-3 [&>*]:pointer-events-auto">
          {count > 1 && (
            <button
              type="button"
              onClick={onPill}
              aria-label={
                reduced
                  ? t('training.phases.next', 'Next phase')
                  : running
                    ? t('training.phases.pause', 'Pause')
                    : t('training.phases.play', 'Play')
              }
              className={OVER_PILL}
              data-testid="drill-detail-phase"
              data-frame={frame + 1}
            >
              {running ? <HiPlay className="h-3.5 w-3.5 text-action" aria-hidden="true" /> : <HiPause className="h-3.5 w-3.5" aria-hidden="true" />}
              {t('training.detail.phaseOf', 'Phase {{n}}/{{total}}', { n: frame + 1, total: count })}
              <span className="ml-1 flex items-center gap-1" aria-hidden="true">
                {Array.from({ length: count }, (_, i) => (
                  <span key={i} className={`block h-[5px] w-5 rounded-full ${i <= frame ? 'bg-action' : 'bg-white/25'}`} />
                ))}
              </span>
            </button>
          )}
          <span className="flex-1" />
          {onFullscreen && (
            // r22: icon only, round like back / star / share, so it covers less of the picture's bottom edge.
            <button
              type="button"
              onClick={onFullscreen}
              aria-label={t('training.detail.fullscreen', 'Full screen')}
              title={t('training.detail.fullscreen', 'Full screen')}
              className={OVER_BTN}
              data-testid="drill-detail-fullscreen"
            >
              <HiOutlineArrowsPointingOut className="h-5 w-5" aria-hidden="true" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** A type's picture on a round magnet, as the Välineet list draws it (a bib: a vest; an own thing: a tag). */
function EquipmentMagnet({ kind }: { kind: EquipmentKind | undefined }) {
  const id = `dd-eq-${useId().replace(/:/g, '')}`;
  let inner: React.ReactNode;
  if (!kind) inner = <HiOutlineTag className="h-5 w-5 text-white/85" />;
  else if (kind === 'bib')
    inner = (
      <svg width={26} height={26} viewBox="0 0 26 26">
        <path d="M8 3h3.2a1.8 1.8 0 0 0 3.6 0H18l4 4-3 3-1-1v14H8V9l-1 1-3-3z" fill="#ff7a1a" stroke="#0b1324" strokeWidth={1.2} strokeLinejoin="round" />
      </svg>
    );
  else inner = <ObjectIcon type={kindIconType(kind)} id={id} px={26} />;
  return <MagnetDisc px={44}>{inner}</MagnetDisc>;
}

/** The picture for an own text row: its first noun when it names a fixed type ("kartiota / ruutu" is a cone). */
const glyphKind = (text: string): EquipmentKind | undefined => kindOfNoun(text.split('/')[0]) ?? undefined;

export interface DrillDetailViewProps {
  drill: Drill;
  /** A MatchOps starter drill (read-only: "Kopioi omaksi") or one of the coach's own ("Muokkaa"). */
  starter: boolean;
  onClose: () => void;
  /** "+ Lisää harjoitustapahtumaan". */
  onAdd: () => void;
  /** Starter: save an own copy. */
  onCopy?: () => void;
  copying?: boolean;
  /** Own: open the editor. */
  onEdit?: () => void;
  onToggleFavorite?: () => void;
  onDuplicate?: () => void;
  onDelete?: () => void;
  /** Another surface is on top (the add sheet, a question): hidden from assistive tech, Escape left to it. */
  covered?: boolean;
}

/**
 * A drill read first (r5 design 5), for the starter drills and the coach's own
 * alike: the picture full width at the top (playing its phases), then
 * "PERUSHARJOITE · RONDO", the name, the minutes / players / ages, Teemat, the
 * numbered Painopisteet, Helpota / Vaikeuta, Välineet as magnets and the
 * instructions. "+ Lisää harjoitustapahtumaan" is the primary action;
 * "Kopioi omaksi" (starter) or "Muokkaa" (own) the second. Own drills also
 * have Monista and Poista at the end, the star over the picture.
 */
export default function DrillDetailView({
  drill,
  starter,
  onClose,
  onAdd,
  onCopy,
  copying = false,
  onEdit,
  onToggleFavorite,
  onDuplicate,
  onDelete,
  covered = false,
}: DrillDetailViewProps) {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const titleId = useId();
  useTrainingSentryArea();
  const [full, setFull] = useState(false);
  const [sharing, setSharing] = useState(false);
  useEscapeToClose(!full && !covered, onClose);
  useModalHardwareBack(true, () => {
    onClose();
    return false;
  });
  // The app behind is inert while the view is open (as TrainingModal does).
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const view = ref.current;
    const appRoot = focusTrapManager.getAppRoot();
    if (!view || !appRoot || appRoot === view || appRoot.contains(view) || view.contains(appRoot)) return;
    focusTrapManager.increment();
    return () => focusTrapManager.decrement();
  }, []);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[data-testid="drill-detail-back"]')?.focus();
  }, []);

  // r28 O11: a futsal drill without a picture shows the futsal court, not grass.
  const placeholder = useMemo(() => emptyDiagram('half', drill.gameType), [drill.gameType]);
  const range = playerRangeText(drill);
  const age = drillAgeLabel(t, drill);
  const facts = [
    drill.durationMinutes > 0 ? { key: 'min', icon: HiOutlineClock, text: t('training.drills.minutesShort', '{{n}} min', { n: drill.durationMinutes }) } : null,
    range ? { key: 'pl', icon: HiOutlineUserGroup, text: t('training.drills.playersShort', '{{range}} pl.', { range }) } : null,
    age ? { key: 'age', icon: null, text: age } : null,
  ].filter((x): x is NonNullable<typeof x> => !!x);
  const tags = drill.focusTags ?? [];
  const equipment = useMemo(() => syncEquipment(drill.equipment.map(resolveEquipment), drill.diagram), [drill.equipment, drill.diagram]);
  const adaptations = [
    { key: 'easier', icon: HiOutlineArrowTrendingDown, label: t('training.drills.easier', 'Easier'), text: drill.easier?.trim() },
    { key: 'harder', icon: HiOutlineArrowTrendingUp, label: t('training.drills.harder', 'Harder'), text: drill.harder?.trim() },
  ].filter((a) => !!a.text);
  const eyebrow = [starter ? t('training.detail.starter', 'Starter drill') : t('training.detail.own', 'Own drill'), categoryLabel(t, drill.category)].join(' · ');
  const lists = useMemo(() => pointListsOf(drill), [drill]);

  const share = useCallback(async () => {
    if (sharing) return;
    setSharing(true);
    try {
      const result = await shareDrill(drill, drillShareText(drill, facts.map((f) => f.text), (kind) => pointListLabel(t, kind)));
      if (result === 'downloaded') showToast(t('training.detail.shareSaved', 'Picture saved.'), 'success');
      if (result === 'copied') showToast(t('training.detail.shareCopied', 'Drill copied as text.'), 'success');
    } catch {
      showToast(t('training.detail.shareFailed', 'Could not share the drill. Try again.'), 'error');
    } finally {
      setSharing(false);
    }
  }, [sharing, drill, facts, showToast, t]);

  return (
    <div
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-hidden={covered || full ? true : undefined}
      className={`s1-canvas fixed inset-0 ${Z_LAYER.modalNested} flex flex-col font-ui text-ink antialiased`}
      style={{ paddingTop: 'env(safe-area-inset-top)' }}
      data-testid="drill-detail"
      data-kind={starter ? 'starter' : 'own'}
    >
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[640px] flex-col">
          <DrillHero diagram={drill.diagram ?? placeholder} drill={drill} onFullscreen={drill.diagram ? () => setFull(true) : null}>
            <button type="button" onClick={onClose} aria-label={t('common.back', 'Back')} className={OVER_BTN} data-testid="drill-detail-back">
              <HiArrowLeft className="h-5 w-5" aria-hidden="true" />
            </button>
            <span className="flex-1" />
            {/* Fix C: the star for a starter drill too (kept in the training settings). */}
            {onToggleFavorite && (
              <button
                type="button"
                onClick={onToggleFavorite}
                aria-pressed={drill.isFavorite}
                aria-label={t('training.drills.favorite', 'Favourite')}
                className={OVER_BTN}
                data-testid="drill-detail-favorite"
              >
                {drill.isFavorite ? <HiStar className="h-5 w-5 text-action" aria-hidden="true" /> : <HiOutlineStar className="h-5 w-5" aria-hidden="true" />}
              </button>
            )}
            {canShareDrill(drill) && (
              <button
                type="button"
                onClick={() => void share()}
                disabled={sharing}
                aria-label={t('training.detail.share', 'Share')}
                className={`${OVER_BTN} disabled:opacity-50`}
                data-testid="drill-detail-share"
              >
                <HiOutlineShare className="h-5 w-5" aria-hidden="true" />
              </button>
            )}
          </DrillHero>

          <div className="flex flex-col gap-5 px-4 pt-4 pb-6">
            <div className="flex flex-col gap-2">
              <p className="text-[12px] font-bold uppercase tracking-[0.14em] text-action" data-testid="drill-detail-eyebrow">
                {eyebrow}
              </p>
              <h2 id={titleId} className="break-words font-display text-[32px] font-extrabold leading-[1.02] text-ink">
                {drill.name}
              </h2>
              {facts.length > 0 && (
                <ul className="mt-1 flex flex-wrap gap-2" data-testid="drill-detail-facts">
                  {facts.map(({ key, icon: Icon, text }) => (
                    <li key={key} className="inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[15px] font-semibold text-ink shadow-[inset_0_0_0_1px_rgb(255_255_255/0.16)]">
                      {Icon && <Icon className="h-4 w-4 text-ink-2" aria-hidden="true" />}
                      {text}
                    </li>
                  ))}
                </ul>
              )}
              {tags.length > 0 && (
                <ul className="flex flex-wrap gap-2" aria-label={t('training.drills.focus', 'Themes')} data-testid="drill-detail-tags">
                  {tags.map((tag) => (
                    <li
                      key={tag}
                      className="inline-flex h-9 items-center rounded-full bg-action/[0.10] px-3.5 text-[15px] font-semibold text-action shadow-[inset_0_0_0_1px_rgb(255_178_36/0.45)]"
                    >
                      {focusTagLabel(t, tag)}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Painopisteet, then Tekninen / Taktinen sisältö (O10): each filled list under its own heading. */}
            {lists.map(({ kind, points }) => (
              <section
                key={kind}
                aria-labelledby={`${titleId}-points-${kind}`}
                className="flex flex-col gap-2.5"
                data-testid={kind === 'goals' ? 'drill-detail-points' : `drill-detail-points-${kind}`}
              >
                <h3 id={`${titleId}-points-${kind}`} className={sectionLabelStyle}>
                  {pointListLabel(t, kind)}
                </h3>
                <ol className="flex flex-col gap-2.5">
                  {points.map((point, i) => (
                    <li key={i} className="flex items-start gap-3 text-[16px] leading-snug text-ink">
                      <span
                        className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-action font-display text-[16px] font-extrabold leading-none text-on-action"
                        aria-hidden="true"
                      >
                        {i + 1}
                      </span>
                      <span className="pt-[3px]">{point}</span>
                    </li>
                  ))}
                </ol>
              </section>
            ))}

            {adaptations.length > 0 && (
              <div className="grid grid-cols-1 gap-2 min-[380px]:grid-cols-2" data-testid="drill-detail-adaptations">
                {adaptations.map(({ key, icon: Icon, label, text }) => (
                  <section key={key} className="s1-list flex flex-col gap-1 p-3" data-testid={`adapt-${key}`}>
                    <h3 className="flex items-center gap-1.5 text-[13px] font-bold uppercase tracking-[0.1em] text-ink-2">
                      <Icon className="h-4 w-4 text-action" aria-hidden="true" />
                      {label}
                    </h3>
                    <p className="whitespace-pre-line text-[15px] leading-snug text-ink">{text}</p>
                  </section>
                ))}
              </div>
            )}

            {equipment.length > 0 && (
              <section aria-labelledby={`${titleId}-kit`} className="flex flex-col gap-2.5">
                <h3 id={`${titleId}-kit`} className={sectionLabelStyle}>
                  {t('training.starter.equipment', 'Equipment')}
                </h3>
                <ul className="flex flex-wrap gap-x-3 gap-y-3" data-testid="drill-detail-equipment">
                  {equipment.map((row, i) => (
                    <li key={`${row.kind ?? row.type}-${i}`} className="flex w-[72px] flex-col items-center gap-1.5 text-center">
                      <EquipmentMagnet kind={row.kind ?? glyphKind(row.type)} />
                      <span className="line-clamp-2 text-[12px] font-semibold leading-tight text-ink-2">{equipmentText(t, row)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {drill.description.trim() && (
              <section aria-labelledby={`${titleId}-desc`} className="flex flex-col gap-2">
                <h3 id={`${titleId}-desc`} className={sectionLabelStyle}>
                  {t('training.drills.description', 'How it works')}
                </h3>
                <TextParagraphs text={drill.description} className="text-[16px] leading-relaxed text-ink" testId="drill-detail-description" />
              </section>
            )}

            {!starter && onDelete && (
              <div className="border-t border-hairline pt-3">
                <button
                  type="button"
                  onClick={onDelete}
                  className="inline-flex min-h-11 items-center gap-2 rounded-full px-3 text-sm font-semibold text-red-300 hover:bg-red-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
                  data-testid="drill-detail-delete"
                >
                  <HiOutlineTrash className="h-5 w-5" aria-hidden="true" />
                  {t('training.detail.delete', 'Delete drill')}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="border-t border-hairline bg-[#121a2e] px-4 pt-3" style={{ paddingBottom: 'max(14px, env(safe-area-inset-bottom))' }}>
        <div className="mx-auto flex w-full max-w-[640px] flex-col gap-2.5">
          <button
            type="button"
            onClick={onAdd}
            // Final review S9: "Lisää harjoitustapahtumaan" was cut at 360 px: the font eases down on a narrow
            // phone (20 px from 435 px up) and a label still too long wraps to two lines instead of ending in "…".
            className={`${primaryButtonStyle} min-h-[56px] w-full font-display font-extrabold tracking-[0.01em]`}
            style={{ fontSize: 'clamp(16px, 4.6vw, 20px)' }}
            data-testid="drill-detail-add"
          >
            <HiPlus className="h-6 w-6 flex-shrink-0" aria-hidden="true" />
            <span className="min-w-0 text-balance text-center leading-[1.1]">{t('training.detail.add', 'Add to a practice session')}</span>
          </button>
          {starter ? (
            <button type="button" onClick={onCopy} disabled={copying} className={`${secondaryButtonStyle} min-h-12 w-full`} data-testid="drill-detail-copy">
              <HiOutlineDocumentDuplicate className="h-5 w-5" aria-hidden="true" />
              {t('training.starter.copy', 'Copy to my drills')}
            </button>
          ) : (
            <div className="grid grid-cols-2 gap-2.5">
              {onDuplicate && (
                <button type="button" onClick={onDuplicate} className={`${secondaryButtonStyle} min-h-12`} data-testid="drill-detail-duplicate">
                  <HiOutlineDocumentDuplicate className="h-5 w-5" aria-hidden="true" />
                  {t('training.detail.duplicate', 'Duplicate')}
                </button>
              )}
              <button type="button" onClick={onEdit} className={`${secondaryButtonStyle} min-h-12 ${onDuplicate ? '' : 'col-span-2'}`} data-testid="drill-detail-edit">
                <HiOutlinePencilSquare className="h-5 w-5" aria-hidden="true" />
                {t('training.detail.edit', 'Edit')}
              </button>
            </div>
          )}
        </div>
      </div>

      {full && drill.diagram && <DiagramFullscreenViewer
          diagram={drill.diagram}
          title={drill.name}
          lists={lists}
          onClose={() => setFull(false)}
        />}
    </div>
  );
}
