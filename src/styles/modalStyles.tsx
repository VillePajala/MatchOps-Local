/**
 * Shared Modal Design System
 *
 * The popup building blocks every modal composes: containers, the header with
 * its close control, form fields, buttons, switches, dialogs and wizards.
 *
 * Visual language: the S1 "Syke Refined" system (tokens and `.s1-*` surfaces
 * in src/app/globals.css, first used by the home screen):
 * - Navy everywhere: the carbon canvas, raised surfaces one step lighter.
 * - Titles are WHITE Barlow Condensed (`font-display`); controls and
 *   text use Inter (`font-ui`, also the app-wide body font).
 * - Amber is reserved for the ONE primary action and for selection (`action`).
 *   Green and red mean results (and red, destruction). No purple or indigo.
 * - Pill buttons and touch targets of at least 44px; visible focus rings.
 */

import React, { useCallback, useRef, useSyncExternalStore } from 'react';
import { HiChevronLeft, HiOutlineXMark } from 'react-icons/hi2';
import { HyphenatedText } from '@/components/HyphenatedText';

/**
 * The house focus ring: amber, only for keyboard focus (`focus-visible`), so a
 * tap does not leave a ring behind on a touch screen.
 */
const focusRing =
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-action focus-visible:ring-offset-2 focus-visible:ring-offset-carbon';

// ============================================================================
// Container & Layout Styles
// ============================================================================

/**
 * Keeps full-screen content clear of the iPhone status bar / Dynamic Island
 * and the home indicator.
 *
 * The root layout sets `viewport-fit=cover` and the iOS status bar to
 * `black-translucent`, so in the iOS home-screen app the page runs under both.
 * `env(safe-area-inset-*)` is the size of those areas there and 0 everywhere
 * else (Android, desktop, a plain browser tab), so this changes nothing off
 * iOS. Put it on the element that is fixed to the screen edges, not on the
 * header or footer inside it: then every header, footer and sticky bar inside
 * is clear without each one having to know.
 */
export const SAFE_AREA_PAD_Y =
  "pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]";

/** The full-screen modal surface: carbon with one soft light from above. */
export const modalContainerStyle =
  `s1-canvas rounded-none flex flex-col border-0 overflow-hidden ${SAFE_AREA_PAD_Y}`;

/**
 * Background effect layers for a modal - now none.
 *
 * This used to lay an indigo soft-light wash over the modal. The S1 system has
 * no purple anywhere and puts the one light in the canvas itself
 * (`modalContainerStyle`), so the layer is gone. The export stays so callers
 * keep compiling; it renders nothing.
 */
export const ModalBackgroundEffects: React.FC = () => null;

// ============================================================================
// Typography Styles
// ============================================================================

/**
 * Page title: white, bold Barlow Condensed. One size for every page (visual
 * step 10): 23px on a 360px phone, never under 22px or over 26px (at normal
 * text size), so a two- or three-word Finnish title fits one line.
 */
const titleBase = "font-display font-bold tracking-[0.01em] text-ink";
export const titleStyle =
  `${titleBase} text-[clamp(1.375rem,6.4vw,1.625rem)]`;

/**
 * The one step down, for a title with a single word this long: a Finnish
 * compound such as "Harjoitustapahtuma" (18) is ~200px at the normal size, wider
 * than the room beside a back arrow and two actions on a 360px phone (~180px), and
 * a word cannot wrap at a space. At 5.6vw it fits there whole (r23; owner
 * 2026-07-17: a title is never cut).
 */
const LONG_WORD_CHARS = 18;
/** Whether a title has a word that may not fit a phone's title row whole. */
export const hasLongWord = (title: string): boolean => title.split(/[\s-]+/).some((word) => word.length >= LONG_WORD_CHARS);
const titleLongWordSize = "text-[clamp(1.25rem,5.6vw,1.625rem)]";

/**
 * The title classes for a given title text: `titleStyle`, or one size step
 * down for a very long single word. Use it for a header that renders its own
 * title from data or translations.
 */
export function titleStyleFor(title: React.ReactNode): string {
  const longWord = typeof title === 'string' && hasLongWord(title);
  return longWord ? `${titleBase} ${titleLongWordSize}` : titleStyle;
}

/** A field's label (13px Inter, secondary ink). */
export const labelStyle =
  "block font-ui text-[13px] font-medium text-ink-2 mb-1.5";

/**
 * The explanatory line under a setting or field. 14px, tertiary ink - one step
 * quieter than `labelStyle`, so a field's label and its help text stay
 * distinguishable.
 */
export const subtextStyle =
  "font-ui text-sm leading-snug text-ink-3";

/**
 * Section label above a group of fields or a list: small, uppercase, tracked.
 * The form system's heading level below the title.
 */
export const sectionLabelStyle =
  "font-ui text-xs font-semibold uppercase tracking-[0.14em] text-ink-3";

/** The heading inside a card, a box or a sheet section: white, sentence case (style guide, "Headings"). */
export const cardHeadingStyle =
  "font-ui text-base font-semibold text-ink";

// ============================================================================
// Card & Section Styles
// ============================================================================

/** A grouped surface (form section, list): solid navy, 22px radius. */
export const cardStyle =
  "s1-list p-4";

/**
 * A notice on Home (offline, update, backup...): one lighter navy card in the
 * page flow under the header (HomeNotices). The caller gives the padding.
 */
export const noticeCardStyle =
  "w-full rounded-2xl bg-surface-2 font-ui text-ink shadow-[inset_0_0_0_1px_rgb(255_255_255/0.10)]";

/**
 * A row INSIDE a card (`cardStyle` / `s1-list`): no border, fill or radius of
 * its own - rows are separated by a hairline above each one (not above the
 * first), like the home lists. A card never holds cards.
 */
export const itemRowStyle =
  "relative min-h-14 flex items-center gap-3 py-2 font-ui before:absolute before:top-0 before:inset-x-0 before:h-px before:bg-hairline first:before:hidden";

/**
 * One grouped list: a single `s1-list` surface whose rows are separated by
 * inset hairlines (no card per row). Rows use `listRowStyle`.
 */
export const groupedListStyle =
  "s1-list overflow-hidden";

/**
 * A 56px row of a grouped list with an inset divider above it (not above the
 * first row). Add `cursor-pointer` / hover where the row is tappable.
 */
export const listRowStyle =
  "relative min-h-14 flex items-center gap-3 pl-[18px] pr-2 font-ui before:absolute before:top-0 before:left-[18px] before:right-0 before:h-px before:bg-hairline first:before:hidden";

/** The small actions popover opened by a row's "more" button. */
export const popoverMenuStyle =
  "absolute right-0 z-50 min-w-[190px] overflow-hidden rounded-2xl bg-surface-2 py-1 font-ui shadow-[inset_0_0_0_1px_rgb(255_255_255/0.10),0_16px_32px_-8px_rgb(2_6_23/0.9)]";

/** One entry of `popoverMenuStyle` (44px target); add `text-loss` for destructive. */
export const popoverItemStyle =
  "flex w-full min-h-11 items-center gap-2.5 px-4 text-left text-[15px] font-medium text-ink-2 transition-colors hover:bg-white/[0.06] focus:outline-none focus-visible:bg-white/[0.08]";

/**
 * A native checkbox drawn as a 50x30 switch (amber when on). Keeping the real
 * `<input type="checkbox">` keeps `.checked`, label association, the keyboard
 * and form semantics; `role="switch"` announces it as a switch.
 */
export const switchInputStyle =
  `relative flex-none appearance-none w-[50px] h-[30px] rounded-full cursor-pointer bg-white/10 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.10)] transition-colors checked:bg-action checked:shadow-none before:content-[''] before:absolute before:top-[3px] before:left-[3px] before:w-[24px] before:h-[24px] before:rounded-full before:bg-ink-2 before:shadow-[0_1px_3px_rgb(0_0_0/0.5)] before:transition-transform checked:before:translate-x-[20px] checked:before:bg-white disabled:opacity-50 disabled:cursor-not-allowed ${focusRing}`;

/**
 * A text link: ink, underlined. Not amber - amber is reserved for the primary
 * action and for selection (the one exception is "Kumoa" in a toast, owner V18).
 * The caller adds the text size and, outside running text, the 44px target.
 */
export const linkStyle =
  "font-semibold text-ink underline decoration-ink-3 underline-offset-[3px] hover:decoration-ink rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-action disabled:opacity-50 disabled:cursor-not-allowed";

/** The quiet link for "not now" and "skip": grey with a line, a 44px target. The caller gives the width. */
export const quietLinkStyle =
  "inline-flex min-h-11 items-center justify-center px-3 font-ui text-sm text-ink-3 hover:text-ink-2 underline decoration-ink-3/60 underline-offset-[3px] rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-action disabled:opacity-50 disabled:cursor-not-allowed";

/**
 * A neutral status badge ("Experimental", "Preview", "Up next", a planner
 * warning): quiet pill, secondary ink. Use this rather than an amber pill -
 * amber is reserved for the primary action and for selection.
 */
export const neutralBadgeStyle =
  "inline-flex items-center gap-1 min-h-[22px] px-2.5 rounded-full bg-white/[0.06] shadow-[inset_0_0_0_1px_rgb(255_255_255/0.10)] font-ui text-xs font-semibold text-ink-2 whitespace-nowrap";

/** A small quiet grey pill (e.g. a connection state). */
export const pillQuietStyle =
  "inline-flex items-center h-[22px] px-2.5 rounded-full bg-white/[0.08] font-ui text-xs font-semibold text-ink-2 whitespace-nowrap";

export const itemRowEditingStyle =
  "bg-surface-2 border-action/60";

// ============================================================================
// Input Styles
// ============================================================================

/**
 * Text field: a 52px dark inset well, 14px radius, 16px text (16px also stops
 * iOS Safari zooming in on focus). Focus draws an amber ring.
 */
export const inputBaseStyle =
  "block w-full min-h-[52px] rounded-[14px] border-0 bg-carbon px-3.5 py-3 font-ui text-base font-medium text-ink placeholder:font-normal placeholder:text-ink-3 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.10),inset_0_2px_4px_rgb(2_6_23/0.5)] transition-shadow focus:outline-none focus:shadow-[inset_0_0_0_1.5px_var(--color-action),0_0_0_4px_rgb(255_178_36/0.14)] disabled:opacity-50 disabled:cursor-not-allowed";

export const textareaStyle =
  `${inputBaseStyle} resize-none`;

/** A select is the same field with a chevron (`.s1-select`) and dark native options. */
export const selectStyle =
  `${inputBaseStyle} s1-select pr-10 [color-scheme:dark] text-ellipsis has-[option[value='']:checked]:font-normal has-[option[value='']:checked]:text-ink-3`;

/** A search field: the house input with room for a leading magnifier icon. */
export const searchInputStyle =
  `${inputBaseStyle} pl-11`;

/**
 * A compact (40px) field that sits at the right end of a settings row.
 * Width is the caller's (`w-36`, ...).
 */
export const inlineFieldStyle =
  `${inputBaseStyle} min-h-10! py-1.5! px-3! text-[15px]! rounded-[14px]!`;

/** The compact field drawn as a select (chevron). */
export const inlineSelectStyle =
  `${inlineFieldStyle} s1-select pr-9! w-auto! shrink-0 [color-scheme:dark] has-[option[value='']:checked]:font-normal has-[option[value='']:checked]:text-ink-3`;

// ============================================================================
// Choice chips
// ============================================================================

/**
 * A 36px control with a 44px touch area: the extra 4px on each side is
 * invisible, so the layout stays. Needs at least 8px between neighbours.
 */
export const touchPadY = "relative after:absolute after:inset-x-0 after:-inset-y-1 after:content-['']";
export const touchPad = "relative after:absolute after:-inset-1 after:content-['']";
/** A text link (about 20px high) with a 44px touch area. */
export const touchPadLink = "relative after:absolute after:-inset-x-1 after:-inset-y-3 after:content-['']";

/**
 * Tap-to-pick chip (e.g. a suggested opponent name): a 36px ghost pill.
 * Pair the selected state with a check icon so selection does not rely on
 * colour alone.
 */
export const chipStyle =
  `${touchPadY} inline-flex items-center gap-1.5 min-h-9 px-3.5 rounded-full font-ui text-sm font-medium text-ink-2 bg-white/[0.03] shadow-[inset_0_0_0_1px_rgb(255_255_255/0.14)] transition-colors hover:bg-white/[0.07] disabled:opacity-50 disabled:cursor-not-allowed ${focusRing}`;

/** The chosen chip: a SOLID amber fill (owner 2026-11-19: a ringed chip read as
 *  "not selected"). Amber is the app's selection colour; the unselected chip
 *  stays an outlined ghost pill, so the two states differ in fill, not hue alone. */
export const chipSelectedStyle =
  `${touchPadY} inline-flex items-center gap-1.5 min-h-9 px-3.5 rounded-full font-ui text-sm font-semibold text-on-action bg-action shadow-[0_2px_6px_-2px_rgb(2_6_23/0.75)] hover:bg-action-hot disabled:opacity-50 disabled:cursor-not-allowed ${focusRing}`;

// ============================================================================
// Segmented control, checkbox and field messages (form system)
// ============================================================================

/**
 * A one-of-few choice (Home/Away, Soccer/Futsal, stats tabs): a raised pill
 * track holding equal segments. The chosen segment is lifted (`s1-seg-on`),
 * like the EN/FI switch on home - a segment is a view/option, not an action,
 * so it is not amber.
 */
export const segmentTrackStyle =
  "flex gap-0.5 p-1 rounded-full s1-raised";

/** 14px; with larger text only as far as four short labels still fit side by side on a phone. */
const segmentText = 'text-[min(0.875rem,4.2vw)]/[1.4286]';

/** One segment of `segmentTrackStyle`: 44px target, quiet until chosen. */
export const segmentStyle =
  `flex-1 min-w-0 min-h-11 px-2 rounded-full font-ui ${segmentText} font-semibold text-ink-3 transition-colors hover:text-ink-2 disabled:opacity-50 disabled:cursor-not-allowed ${focusRing}`;

/** The chosen segment. */
export const segmentSelectedStyle =
  `flex-1 min-w-0 min-h-11 px-2 rounded-full font-ui ${segmentText} font-semibold text-ink s1-seg-on disabled:opacity-50 disabled:cursor-not-allowed ${focusRing}`;

/**
 * A segment sized to its label and never wrapped, for a short choice with one long label (the team
 * form's "Mikä tahansa | Jalkapallo | Futsal"); otherwise segmentStyle / segmentSelectedStyle.
 */
export const segmentFitStyle =
  `flex-auto min-w-0 min-h-11 px-2 whitespace-nowrap rounded-full font-ui ${segmentText} font-semibold text-ink-3 transition-colors hover:text-ink-2 disabled:opacity-50 disabled:cursor-not-allowed ${focusRing}`;

/** The chosen segmentFitStyle. */
export const segmentFitSelectedStyle =
  `flex-auto min-w-0 min-h-11 px-2 whitespace-nowrap rounded-full font-ui ${segmentText} font-semibold text-ink s1-seg-on disabled:opacity-50 disabled:cursor-not-allowed ${focusRing}`;

/**
 * The fitted segment where the text around it is set in px (Treenit): the same segment, but its label
 * keeps 14px at 150 % text like its neighbours, so a row of up to five choices stays on one line. A
 * track that hugs its labels adds its own side padding.
 */
export const segmentFixedStyle =
  `flex-auto min-w-0 min-h-11 px-[6px] whitespace-nowrap tabular-nums rounded-full font-ui text-[14px] font-semibold text-ink-3 transition-colors hover:text-ink-2 disabled:opacity-50 disabled:cursor-not-allowed ${focusRing}`;

/** The chosen segmentFixedStyle. */
export const segmentFixedSelectedStyle =
  `flex-auto min-w-0 min-h-11 px-[6px] whitespace-nowrap tabular-nums rounded-full font-ui text-[14px] font-semibold text-ink s1-seg-on disabled:opacity-50 disabled:cursor-not-allowed ${focusRing}`;

// ============================================================================
// Plus / minus
// ============================================================================

/**
 * A number with − and +: one dark pill holding a `stepperButtonStyle` on each side of the value.
 * Set in px: the pill keeps its size at 150 % text, so the row it sits in does not outgrow the phone.
 */
export const stepperWellStyle =
  "inline-flex min-h-[44px] flex-none items-center rounded-full bg-carbon shadow-[inset_0_0_0_1px_rgb(255_255_255/0.10),inset_0_2px_4px_rgb(2_6_23/0.5)]";

/** The − / + of `stepperWellStyle`: a 44px target. */
export const stepperButtonStyle =
  `flex h-[44px] w-[44px] flex-none items-center justify-center rounded-full text-ink-2 transition-colors hover:text-ink disabled:opacity-35 disabled:cursor-not-allowed ${focusRing}`;

/** The typed number inside `stepperWellStyle`. The caller gives the width. */
export const stepperInputStyle =
  "h-[40px] min-w-0 rounded-md bg-transparent text-center font-display text-[18px] font-bold tabular-nums text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-action [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none";

/** The large − / + (48px circles, no pill), only for scores and the match clock. */
export const stepperLargeButtonStyle =
  `flex h-[48px] w-[48px] flex-none items-center justify-center rounded-full bg-white/[0.06] text-ink transition-colors hover:bg-white/[0.1] active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed ${focusRing}`;

/** The native checkbox drawn as the house 24px amber check (`.s1-check`). */
export const checkboxStyle =
  "s1-check";

/** The hint under a field (13px, tertiary ink). */
export const fieldHintStyle =
  "mt-1.5 font-ui text-[13px] leading-snug text-ink-3";

/** A field's validation message (13px, red). */
export const fieldErrorStyle =
  "mt-1.5 font-ui text-[13px] leading-snug text-loss";

/** Add to an input/select whose value is invalid: a red ring in place of the hairline. */
export const inputErrorStyle =
  "shadow-[inset_0_0_0_1.5px_var(--color-loss)]!";

// ============================================================================
// Button Styles
// ============================================================================

// Pills with a 44px minimum height (touch target). `min-h` rather than a fixed
// height so callers that add their own padding still get a full target. The label grows
// with the phone's text size; the icon keeps
// its size, and the side padding does not grow, to leave the room for the text.
const buttonBaseStyle =
  `inline-flex items-center justify-center gap-[8px] min-h-11 px-[20px] py-2.5 rounded-full font-ui text-[0.9375rem] font-semibold transition-[filter,background-color,color] [&>svg]:shrink-0 disabled:opacity-50 disabled:cursor-not-allowed ${focusRing}`;

/**
 * The ONE primary action on a surface: the amber-to-orange pill, always in
 * Inter. Three sizes, picked by where the button sits - never by adding a
 * text size or weight after the style (Tailwind orders its CSS itself, so such
 * an override may silently do nothing):
 *
 * - small (this one): 15px semibold (in rem, so it grows with the text size), 44px high - inside cards and dialogs;
 * - `primaryButtonStandardStyle`: 16px bold, 48px - the one save/done of a view;
 * - `primaryButtonLargeStyle`: 17px bold, 56px - Home and Treenit cards, and
 *   the views used on the field.
 *
 * Its fill is a gradient (background-image), so a caller cannot recolour it
 * with a `bg-*` colour utility - use `dangerButtonStyle` for a destructive
 * confirm instead of overriding this one.
 */
export const primaryButtonStyle =
  `${buttonBaseStyle} s1-primary`;

const primaryButtonBoldBase =
  `s1-primary flex items-center justify-center rounded-full text-center font-ui font-bold transition-[filter] disabled:cursor-not-allowed ${focusRing}`;

/** The primary action, standard size (see `primaryButtonStyle`). The caller gives the width. */
export const primaryButtonStandardStyle =
  `${primaryButtonBoldBase} min-h-12 gap-2 px-5 py-2 text-base`;

/**
 * The primary action, large size (see `primaryButtonStyle`). The caller gives
 * the width. `min-h`, not `h`: at 150 % text a label that needs two lines
 * grows the pill instead of spilling out of it.
 */
export const primaryButtonLargeStyle =
  `${primaryButtonBoldBase} min-h-14 gap-2 px-5 py-2 text-[1.0625rem] leading-tight`;

/**
 * The large size where the text around it is set in px (Treenit, the goal
 * log): the same button at normal text size, but its label keeps 17px at 150 %
 * text like its neighbours, so a long label stays on its line.
 */
export const primaryButtonLargeFixedStyle =
  `${primaryButtonBoldBase} min-h-14 gap-[8px] px-[20px] py-[8px] text-[17px] leading-tight`;

/** Everything that is not the primary action: an outline on near-nothing. */
export const secondaryButtonStyle =
  `${buttonBaseStyle} s1-ghost text-ink`;

/**
 * An in-page destructive action (delete, reset, clear): a red-tinted pill.
 * Tinted, not solid - the solid red is kept for the one final confirm of a
 * confirm dialog (`dangerConfirmButtonStyle`).
 */
export const dangerButtonStyle =
  `${buttonBaseStyle} bg-loss/[0.12] text-loss shadow-[inset_0_0_0_1px_rgb(255_107_107/0.35)] hover:bg-loss/20`;

const goalButtonBase =
  `min-h-12 min-w-0 px-3 rounded-full flex items-center justify-center font-ui font-bold leading-tight text-center transition-[background-color] active:scale-[0.98] ${focusRing}`;

/**
 * "Goal for us" and "Opponent +1" on a page: the clock's two goal buttons
 * (TimerOverlay), one step smaller. White for ours, a red outline for a goal
 * against us - not amber: neither is the page's main action.
 */
export const teamGoalButtonStyle =
  `${goalButtonBase} text-[clamp(15px,4.5vw,17px)] bg-[#e6e9ee] text-carbon shadow-[inset_0_1px_0_rgb(255_255_255/0.6)] hover:bg-white`;
export const opponentGoalButtonStyle =
  `${goalButtonBase} px-1! text-[clamp(14px,4.2vw,16px)] text-loss bg-[rgb(255_107_107/0.07)] shadow-[inset_0_0_0_1px_rgb(255_107_107/0.5)] hover:bg-[rgb(255_107_107/0.12)]`;

/**
 * The final confirm button of a destructive confirm dialog: solid, toned red.
 * Only there - every other destructive action uses `dangerButtonStyle`.
 */
export const dangerConfirmButtonStyle =
  `${buttonBaseStyle} bg-[#d13438] text-white hover:bg-[#dc4246] shadow-[inset_0_1px_0_rgb(255_255_255/0.14)]`;

/**
 * Kept for compatibility. Green is reserved for results in the S1 system, so a
 * "confirm" action is simply the primary action.
 */
export const successButtonStyle =
  primaryButtonStyle;

// ============================================================================
// Icon Button Styles
// ============================================================================

export const iconButtonBaseStyle =
  `inline-flex items-center justify-center min-h-11 min-w-11 rounded-full transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${focusRing}`;

export const iconButtonEditStyle =
  `${iconButtonBaseStyle} text-ink-3 hover:text-ink hover:bg-white/[0.06]`;

export const iconButtonDangerStyle =
  `${iconButtonBaseStyle} text-ink-3 hover:text-loss hover:bg-loss/10`;

export const iconButtonSuccessStyle =
  `${iconButtonBaseStyle} text-action hover:bg-white/[0.06]`;

export const iconButtonCancelStyle =
  `${iconButtonBaseStyle} text-ink-3 hover:text-ink hover:bg-white/[0.06]`;

// ============================================================================
// Badge Styles
// ============================================================================

export const badgeArchivedStyle =
  "inline-flex items-center h-[22px] px-2.5 rounded-full bg-white/[0.08] font-ui text-xs font-semibold text-ink-2";

export const badgeAwardStyle =
  "inline-flex items-center gap-1 h-[22px] px-2.5 rounded-full bg-action/[0.08] shadow-[inset_0_0_0_1px_rgb(255_178_36/0.45)] font-ui text-xs font-semibold text-action";

// ============================================================================
// Header/Footer Styles
// ============================================================================

export const headerStyle =
  "flex justify-center items-center pt-10 pb-4 px-6 flex-shrink-0";

export const footerStyle =
  "px-4 py-3 border-t border-hairline flex justify-end items-center gap-3 flex-shrink-0";

// ============================================================================
// Helper Components
// ============================================================================

export const ModalContainer: React.FC<{
  children: React.ReactNode;
  /** Ref to the modal root, so consumers can wire useFocusTrap (house modal behaviour). */
  containerRef?: React.Ref<HTMLDivElement>;
  /** Accessible dialog name; providing it also stamps role="dialog" + aria-modal. */
  'aria-label'?: string;
}> = ({ children, containerRef, 'aria-label': ariaLabel }) => (
  <div
    ref={containerRef}
    className={`${MODAL_BACKDROP} ${Z_LAYER.modal}`}
    {...(ariaLabel ? { role: 'dialog', 'aria-modal': true, 'aria-label': ariaLabel, tabIndex: -1 } : {})}
  >
    <div className={`${modalContainerStyle} relative h-full w-full`}>
      <div className="relative z-10 flex flex-col min-h-0 h-full">
        {children}
      </div>
    </div>
  </div>
);

export const ModalHeader: React.FC<{ title: string }> = ({ title }) => (
  <div className={headerStyle}>
    <h2 className={titleStyle}>{title}</h2>
  </div>
);

export const ModalFooter: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className={footerStyle}>
    {children}
  </div>
);

export const ScrollableContent: React.FC<{
  children: React.ReactNode;
  className?: string;
  /** Optional scroll listener (e.g. collapse-on-scroll chrome). */
  onScroll?: React.UIEventHandler<HTMLDivElement>;
  /** The scrolling element itself (e.g. to go back to the top). */
  scrollRef?: React.Ref<HTMLDivElement>;
  'data-testid'?: string;
}> = ({ children, className = '', onScroll, scrollRef, 'data-testid': testId }) => (
  <div ref={scrollRef} className={`flex-1 overflow-y-auto min-h-0 ${className}`} onScroll={onScroll} data-testid={testId}>
    {children}
  </div>
);

// ============================================================================
// Collapsing modal chrome (modal-chrome slimming, 2026-07-17)
// ============================================================================
//
// Generalizes the Playing-Time Planner's bespoke collapse-on-scroll so every
// modal can drop its footer and reclaim phone space:
//  - the TITLE ROW (X close + title + a small pinned action cluster) is
//    always visible - iOS/desktop have no hardware back, so a modal must
//    keep one on-screen exit;
//  - the COLLAPSING REGION (tabs, add buttons, read-only counters - anything
//    non-title, per owner decision 2026-07-17) shrinks away on scroll-down
//    and returns on scroll-up.
// The small action cluster stays pinned (a Save that vanishes when you
// scroll to a form's end helps no one); the bulky extras collapse.

export interface CollapsingHeaderController {
  outerRef: React.RefObject<HTMLDivElement | null>;
  innerRef: React.RefObject<HTMLDivElement | null>;
  /** Wire to the ScrollableContent's onScroll. */
  onScroll: React.UIEventHandler<HTMLDivElement>;
  /** Fully reveal the region (call when the collapsing content changes, e.g. tab switch). */
  reset: () => void;
}

/** Imperative collapse-on-scroll for a modal's non-title chrome. */
export function useCollapsingHeader(): CollapsingHeaderController {
  const outerRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const offsetRef = useRef(0);
  const lastYRef = useRef(0);

  const apply = useCallback((offset: number) => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;
    const h = inner.offsetHeight;
    const clamped = Math.max(0, Math.min(h, offset));
    offsetRef.current = clamped;
    outer.style.height = `${h - clamped}px`;
    inner.style.transform = `translateY(-${clamped}px)`;
    inner.setAttribute('aria-hidden', clamped >= h && h > 0 ? 'true' : 'false');
  }, []);

  const onScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const y = e.currentTarget.scrollTop;
    const delta = y - lastYRef.current;
    lastYRef.current = y;
    if (delta === 0) return;
    // At (or rubber-banding past) the top the region is always fully shown.
    apply(y <= 0 ? 0 : offsetRef.current + delta);
  }, [apply]);

  const reset = useCallback(() => {
    lastYRef.current = 0;
    offsetRef.current = 0;
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (outer && inner) {
      outer.style.height = '';
      inner.style.transform = '';
      inner.setAttribute('aria-hidden', 'false');
    }
  }, []);

  return { outerRef, innerRef, onScroll, reset };
}

// The close X shows ONLY where there is no reliable back affordance (owner
// decision 2026-07-17, refined): a desktop pointer (mouse) OR an iOS
// home-screen PWA (standalone Safari has no back gesture at all). It is
// hidden on Android TWA (hardware back) and mobile Safari (browser back +
// edge-swipe), where a visible X is redundant. See useModalCloseVisible.
//
// A 44px round raised button. No display utility here: callers add `flex` or
// `hidden` from useModalCloseVisible.
export const modalCloseButtonStyle =
  `items-center justify-center w-11 h-11 rounded-full s1-raised text-ink-2 hover:text-ink transition-colors flex-shrink-0 ${focusRing}`;

function subscribeCloseVisibility(cb: () => void): () => void {
  const mq = typeof window !== 'undefined' && window.matchMedia
    ? window.matchMedia('(pointer: fine)')
    : null;
  mq?.addEventListener?.('change', cb);
  return () => mq?.removeEventListener?.('change', cb);
}

function getCloseVisibilitySnapshot(): boolean {
  const nav = window.navigator as Navigator & { standalone?: boolean };
  const finePointer = window.matchMedia?.('(pointer: fine)')?.matches ?? true;
  return finePointer || nav.standalone === true;
}

/** True where the modal X should show: desktop pointer OR iOS standalone PWA.
 *  SSR/test snapshot is `true` (show), so no missing-X flash and tests find it. */
export function useModalCloseVisible(): boolean {
  return useSyncExternalStore(subscribeCloseVisibility, getCloseVisibilitySnapshot, () => true);
}

// Sticky single-primary bottom bar (owner decision 2026-07-17): the ONE
// commit action for a form/wizard modal, pinned and thumb-reachable -
// replaces the old Cancel+Save footer (Cancel is the header X / hardware
// back). Utilities do NOT live here; they go inline by their content.
export const modalStickyBarStyle =
  "flex-shrink-0 px-4 pt-3 pb-4 border-t border-hairline";

export const ModalStickyPrimary: React.FC<{
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
  className?: string;
  /** Optional stable anchor (e.g. for the guided tour's spotlight). */
  dataTestId?: string;
}> = ({ onClick, disabled, children, className = '', dataTestId }) => (
  <div className={`${modalStickyBarStyle} ${className}`}>
    {/* The amber pill at 48px: a full-width thumb target, kept below the
        mocks' 56px because the full-height version read as too heavy (owner
        feedback 2026-07-17). */}
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      data-testid={dataTestId}
      className={`${primaryButtonStandardStyle} w-full`}
    >
      {children}
    </button>
  </div>
);

/**
 * A switch row inside a card: no fill, border or radius of its own (a card
 * never holds cards). Consecutive rows are split by a hairline above each one
 * except the first; group several switches in a wrapper with no gap.
 */
export const switchRowStyle =
  `relative w-full min-h-14 flex items-center justify-between gap-3 py-2 text-left font-ui text-[15px] font-medium text-ink rounded-none transition-colors disabled:opacity-50 disabled:cursor-not-allowed before:absolute before:top-0 before:inset-x-0 before:h-px before:bg-hairline first:before:hidden ${focusRing}`;

/**
 * A settings switch: label on the left, a 50x30 track with a thumb on the
 * right, amber when on (amber = selection). Replaces the full-width on/off BUTTON that used to carry
 * these settings (owner, 2026-09-30: a button that is indigo when on and
 * slate when off reads as "a button to press" in both states, so nobody could
 * tell Harjoitusottelu or Sisällytä kausitilastoihin on from off). The state
 * lives in the thumb's position and the track colour; `role="switch"` and
 * `aria-checked` announce it. Still one full-width row, still solid.
 */
export const ModalSwitch: React.FC<{
  checked: boolean;
  onToggle: () => void;
  children: React.ReactNode;
  /** One short line under the label, e.g. what "on" means. */
  hint?: React.ReactNode;
  disabled?: boolean;
  className?: string;
  /** Optional stable test anchor. */
  dataTestId?: string;
}> = ({ checked, onToggle, children, hint, disabled, className = '', dataTestId }) => {
  // The hint describes the switch; it must not become part of its name, or
  // "Harjoitusottelu" would read as "Harjoitusottelu Ei näy kilpailutilastoissa".
  const hintId = React.useId();
  return (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-describedby={hint ? hintId : undefined}
    onClick={onToggle}
    disabled={disabled}
    className={`${switchRowStyle} ${className}`}
    data-testid={dataTestId}
  >
    <span className="min-w-0">
      <span className="block">{children}</span>
      {hint && <span id={hintId} aria-hidden="true" className="block text-[13px] font-normal leading-snug text-ink-3 mt-0.5">{hint}</span>}
    </span>
    <span
      aria-hidden="true"
      className={`relative flex-none w-[50px] h-[30px] rounded-full transition-colors ${checked ? 'bg-action' : 'bg-white/10 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.10)]'}`}
    >
      <span
        // px like its 50 x 30 track: rem sizes grew the knob out of the track at a large text size (r36).
        className={`absolute top-[3px] left-[3px] w-[24px] h-[24px] rounded-full shadow-[0_1px_3px_rgb(0_0_0/0.5)] transition-transform ${checked ? 'translate-x-[20px] bg-white' : 'bg-ink-2'}`}
      />
    </span>
  </button>
  );
};

/**
 * The page top: every full page and full-screen popup uses this one (visual
 * step 10). Back or close in the left slot, the title centred (left beside a
 * back arrow), up to two round actions on the right, and an optional collapsing
 * region below (`children`). The only other page top is a picture's: dark glass
 * buttons on the picture itself, back on the left (DrillDetailView).
 */
export const CollapsibleModalHeader: React.FC<{
  title: React.ReactNode;
  /** Left out: a step with no way back or out in its top (the quick plan). */
  onClose?: () => void;
  closeLabel?: string;
  /** Lock the close control (e.g. while an in-flight op must not be
      interrupted by closing the modal). Mirrors the old footer Done's
      `disabled`. */
  closeDisabled?: boolean;
  /** Pinned top-right cluster: primary action + utilities (Q2). Stays visible. */
  actions?: React.ReactNode;
  /** Collapsing region below the title row (tabs, add buttons, counters). */
  children?: React.ReactNode;
  collapse?: CollapsingHeaderController;
  /**
   * Id stamped on the <h2>, so the modal that owns this header can point its
   * `aria-labelledby` at the title already on screen.
   *
   * Ten modals had no accessible name at all, and most of them render a title
   * that depends on state ("New player" vs "Edit player"). Duplicating that
   * expression into an aria-label would have meant two sources of truth for
   * the same words; naming the element the user can already see does not.
   *
   * Generate it with React.useId() in the caller so two open modals cannot
   * collide.
   */
  titleId?: string;
  /** Optional stable test anchor for the close X. */
  closeTestId?: string;
  /** Focus target for a surface that puts focus on its back or close button. */
  closeRef?: React.Ref<HTMLButtonElement>;
  /** Show the X on phones with their own back too (default: only where there is none, useModalCloseVisible). */
  closeAlways?: boolean;
  /** The title's heading level: 1 where the page is the whole screen, not a popup. */
  headingLevel?: 1 | 2;
  /**
   * A page-like surface (the Treenit session editor): a "<" back arrow on the
   * left on every screen size, and the title beside it, left-aligned - as in
   * the approved r5 design. Same `onClose`, same label.
   */
  back?: boolean;
}> = ({ title, onClose, closeLabel = 'Close', closeDisabled, actions, children, collapse, titleId, closeTestId, closeRef, closeAlways = false, headingLevel = 2, back = false }) => {
  const closeVisible = useModalCloseVisible();
  const showClose = !!onClose && (closeVisible || closeAlways || back);
  const Heading = headingLevel === 1 ? 'h1' : 'h2';
  // Balanced fixed-width side slots keep the title centered when the X shows or
  // a right-side action cluster is present. But on phones (X hidden) with no
  // actions, those 40px slots just steal width and wrap otherwise-one-line
  // titles - so collapse both to give the title the full row (owner feedback).
  // Both slots are a real 44px (`w-11`) when reserved: the right one is an
  // invisible spacer matching the X, so the title sits on the true centre line.
  const reserveSides = showClose || !!actions;
  const sideSlot = reserveSides ? 'min-w-11' : 'w-0';
  // Beside a back arrow the title is not centred, so an empty right slot has nothing to balance.
  const rightSlot = back && !actions ? 'w-0' : sideSlot;

  return (
  <div className="flex-shrink-0">
    <div className="flex items-center gap-2 pt-8 pb-3 px-4">
      <div className={`flex items-center justify-start ${back ? 'shrink-0' : `${sideSlot} shrink-0`}`}>
        {onClose && <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          disabled={closeDisabled}
          aria-label={closeLabel}
          title={closeLabel}
          data-testid={closeTestId}
          className={`${showClose ? 'flex' : 'hidden'} ${back ? `items-center justify-center w-11 h-11 -ml-2 rounded-full text-ink hover:bg-white/[0.06] flex-shrink-0 ${focusRing}` : modalCloseButtonStyle} disabled:opacity-50 disabled:cursor-not-allowed`}
        >
          {back ? <HiChevronLeft className="w-6 h-6" aria-hidden="true" /> : <HiOutlineXMark className="w-5 h-5" />}
        </button>}
      </div>
      {/* No truncation: the full title must always show (owner feedback
          2026-07-17). Centered (left beside a back arrow); a very long word takes
          one size step down (titleStyleFor). A single word that still cannot fit
          breaks with a hyphen at a syllable (HyphenatedText + `hyphens-auto`, r23);
          `break-words` only as the very last resort, never overflow/clipping. */}
      <Heading id={titleId} className={`${titleStyleFor(title)} flex-1 ${back ? 'text-left' : 'text-center'} text-balance hyphens-auto break-words leading-tight min-w-0`}>
        {typeof title === 'string' ? <HyphenatedText text={title} /> : title}
      </Heading>
      <div className={`flex items-center justify-end gap-1.5 ${rightSlot} shrink-0`}>{actions}</div>
    </div>
    {children && (
      <div ref={collapse?.outerRef} className="overflow-hidden border-b border-hairline">
        <div ref={collapse?.innerRef}>{children}</div>
      </div>
    )}
  </div>
  );
};

// ============================================================================
// Dialog/Overlay Backdrop Styles
// ============================================================================

/**
 * Standard backdrop for all dialog-style overlays: the carbon canvas.
 */
export const dialogBackdropStyle =
  "fixed inset-0 s1-canvas flex items-center justify-center";

/**
 * Standard dialog container style for smaller modals (confirmation, etc.):
 * a solid navy card with the list surface's 22px radius, 16px from the screen's
 * sides. The margin is part of the width: with `w-full mx-4` the card touched both
 * edges when its backdrop was a column (`#app-root > div` in globals.css).
 * `DialogBackdrop` has its own 16px: inside it, add `w-full!`. Taller than the
 * screen (large text), the card scrolls, so its buttons stay reachable.
 */
export const dialogContainerStyle =
  "s1-list p-6 max-w-md w-[calc(100%-2rem)] max-h-[calc(100dvh-2rem)] overflow-y-auto";

/**
 * The answer buttons of a dialog, in the DOM order [cancel, action]. Side by side
 * they are equally wide, the action on the right. When either label does not fit
 * its half on one line, they stack at full width with the action ON TOP and cancel
 * at the bottom, nearest the thumb: a hurried tap low on the screen then cancels.
 * It is CSS only (each half is at least as wide as its label, so the row wraps,
 * upwards), so focus and Tab order are the same in both layouts.
 */
export const dialogActionsStyle =
  "flex flex-wrap-reverse gap-3 *:min-w-fit *:grow *:basis-[calc(50%-6.5px)]";

/** Title of a centered dialog or wizard: white Barlow Condensed. */
export const dialogTitleStyle =
  "font-display text-2xl font-bold leading-tight text-ink";

/** Body copy of a centered dialog. */
export const dialogBodyStyle =
  "font-ui text-[15px] leading-relaxed text-ink-2";

/** The centring layer of the full-screen backdrops: 16px all round, more
 *  where the iPhone's status bar or home indicator needs it (see SAFE_AREA_PAD_Y). */
const DIALOG_BACKDROP_INNER =
  "relative z-10 flex items-center justify-center w-full h-full px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]";

/**
 * Full-screen dialog backdrop on the carbon canvas.
 *
 * The two blurred sky-blue glows this used to carry are gone: blue is not in
 * the S1 palette, and a blur costs a compositor pass on the cheap Android
 * hardware this app is meant to run well on. The canvas carries its own light.
 */
export const DialogBackdrop: React.FC<{
  children: React.ReactNode;
  className?: string;
  onClick?: (e: React.MouseEvent) => void;
}> = ({ children, className = '', onClick }) => (
  <div
    className={`${dialogBackdropStyle} overflow-hidden ${className}`}
    onClick={onClick}
  >
    <div className={DIALOG_BACKDROP_INNER}>
      {children}
    </div>
  </div>
);

// ============================================================================
// Wizard Modal Styles (Migration, Import dialogs)
// ============================================================================

/**
 * @deprecated Use WizardBackdrop component instead for consistent visuals.
 */
export const wizardBackdropStyle =
  "fixed inset-0 z-[80] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4";

/**
 * Wizard backdrop on the carbon canvas (see DialogBackdrop).
 * Use this component for all wizard-style modals (Migration, Import, etc.)
 */
export const WizardBackdrop: React.FC<{
  children: React.ReactNode;
  className?: string;
  onClick?: (e: React.MouseEvent) => void;
}> = ({ children, className = '', onClick }) => (
  <div
    className={`fixed inset-0 z-[80] s1-canvas flex items-center justify-center overflow-hidden ${className}`}
    onClick={onClick}
  >
    <div className={DIALOG_BACKDROP_INNER}>
      {children}
    </div>
  </div>
);

export const wizardModalStyle =
  "relative w-full max-w-md s1-list max-h-[90vh] flex flex-col";

export const wizardModalLargeStyle =
  "relative w-full max-w-lg s1-list max-h-[85vh] flex flex-col";

export const wizardHeaderStyle =
  "flex items-center justify-between gap-3 px-5 py-3 border-b border-hairline";

export const wizardTitleStyle =
  dialogTitleStyle;

export const wizardContentStyle =
  "px-5 py-5 overflow-y-auto flex-1 min-h-0";

export const wizardFooterStyle =
  "px-5 py-4 border-t border-hairline flex gap-3 justify-end";

// Data summary boxes: a dark inset well inside the wizard card.
export const dataSummaryBoxStyle =
  "bg-carbon/60 rounded-2xl p-4 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.06)]";

export const dataSummaryTitleStyle =
  "font-ui text-[13px] font-semibold text-ink-2 mb-2 flex items-center gap-2";

// Status indicator dots (data identity: this device vs the cloud)
export const localDataDotStyle = "w-2 h-2 rounded-full bg-action";
export const cloudDataDotStyle = "w-2 h-2 rounded-full bg-sky-400";

// Alert boxes: a tinted well with a matching hairline ring.
export const warningBoxStyle =
  "rounded-2xl p-4 bg-action/[0.08] shadow-[inset_0_0_0_1px_rgb(255_178_36/0.35)]";

export const errorBoxStyle =
  "rounded-2xl p-4 bg-loss/[0.08] shadow-[inset_0_0_0_1px_rgb(255_107_107/0.35)]";

export const successBoxStyle =
  "rounded-2xl p-4 bg-win/[0.08] shadow-[inset_0_0_0_1px_rgb(63_224_140/0.35)]";

export const infoBoxStyle =
  "rounded-2xl p-4 bg-white/[0.04] shadow-[inset_0_0_0_1px_rgb(255_255_255/0.10)]";

// Progress bar
export const progressBarContainerStyle =
  "h-3 bg-white/10 rounded-full overflow-hidden";

export const progressBarFillStyle =
  "h-full transition-all duration-300";

// Close button (X): the same 44px round raised button as the modal header's.
export const wizardCloseButtonStyle =
  `inline-flex items-center justify-center w-[44px] h-[44px] flex-shrink-0 rounded-full s1-raised text-ink-2 hover:text-ink transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${focusRing}`;


// ---------------------------------------------------------------------------
// Backdrops and stacking order
//
// These arrived later than the rest of this file and briefly lived in
// src/config/modalStyles.ts - a second module with the same name, which is
// exactly the confusion this file exists to prevent. Moved here so there is
// ONE place to look for modal chrome.
//
// They sit alongside dialogBackdropStyle/wizardBackdropStyle rather than
// replacing them: those two carry their own ambient-glow components, and
// folding four backdrop concepts into one is a change that deserves to be
// made on purpose rather than as a side effect of moving files.
// ---------------------------------------------------------------------------

/**
 * The one backdrop.
 *
 * No blur. Three modals had `backdrop-blur-sm` and twenty did not; matching
 * the twenty changes the fewest pixels, and a blur behind a full-screen sheet
 * costs a compositor pass on exactly the cheap Android hardware this app is
 * meant to run well on.
 *
 * Written `bg-black/70` rather than the `bg-black bg-opacity-70` it replaces:
 * same output, but the opacity utility is Tailwind 3 syntax and this project
 * is on Tailwind 4. *
 * No font class: the backdrops used to carry `font-display`, which did nothing
 * until the S1 redesign defined it as Barlow Condensed - at which point it
 * would have switched every modal's text to the display face. A modal's text
 * inherits the app font; the shared pieces set `font-ui`/`font-display`
 * themselves.
 */
export const MODAL_BACKDROP =
  'fixed inset-0 bg-black/70 flex items-center justify-center';

/**
 * The backdrop for something that opens ON TOP of another surface and has to
 * be resolved before anything else: a confirm, a blocking progress overlay.
 *
 * Lighter than the plain backdrop but blurred, which is the point - the parent
 * stays visible enough to keep your place, and out of focus enough to say
 * "this one first". The app already did this in three places and simply had
 * not named it; one inline delete confirm had drifted to an unblurred 50% and
 * is brought back in line here.
 *
 * The blur cost that rules it out for ordinary modals is acceptable here
 * because these are short-lived and rarely more than one deep.
 */
export const MODAL_BACKDROP_BLOCKING =
  'fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center';

/**
 * What sits on top of what.
 *
 * The ladder was inferred from what the app already does, not invented - the
 * numbers are the ones in use, given names so the next modal picks a rung
 * instead of guessing a number one higher than whatever it must beat.
 *
 * Gaps between rungs are intentional: something will eventually need to sit
 * between two of these, and it should not have to renumber the ladder.
 */
export const Z_LAYER = {
  /** Field overlays and in-page affordances that sit above the pitch. */
  fieldOverlay: 'z-[25]',
  /**
   * Scrim behind a slide-up PANEL or menu - the field tools sheet, the control
   * bar menu. Not a modal backdrop: a panel is dismissed by tapping past it
   * rather than resolved, so its scrim is lighter and sits below the modal
   * layer on purpose.
   */
  panelScrim: 'z-[40]',
  /** A blocking overlay owned by a screen rather than a dialog. */
  screenOverlay: 'z-[50]',
  /** The ordinary modal layer - most of the app's dialogs. */
  modal: 'z-[60]',
  /** A modal opened FROM a modal, which must cover its parent. */
  modalNested: 'z-[70]',
  /** Full-screen takeovers: wizards, first-run, the guided tour. */
  takeover: 'z-[80]',
  /** Confirms and destructive prompts - always above their subject. */
  confirm: 'z-[85]',
  /** Toasts, which must clear everything including a confirm. */
  toast: 'z-[100]',
} as const;

export type ZLayer = keyof typeof Z_LAYER;

// ============================================================================
// Match view (stacked): the top panel, the pitch, then the control strip
// ============================================================================

/**
 * The control capsule in its strip below the pitch: a solid raised navy pill
 * on the app's carbon background. Solid, not glass - nothing sits behind it.
 */
export const matchCapsuleStyle =
  "bg-surface-2 shadow-[inset_0_1px_0_rgb(255_255_255/0.08),inset_0_0_0_1px_rgb(255_255_255/0.06),0_8px_24px_rgb(0_0_0/0.45)]";

/** A round tool button sitting on the grass (field tools, sync status):
 *  40px of light navy glass, with an invisible pad taking the touch target
 *  to 44px. */
export const matchFieldToolStyle =
  `relative inline-flex items-center justify-center w-[40px] h-[40px] shrink-0 rounded-full text-white bg-[rgb(15_23_42/0.7)] backdrop-blur-[12px] shadow-[inset_0_0_0_1px_rgb(255_255_255/0.1),0_6px_12px_-8px_rgb(2_6_23/0.7)] transition-colors hover:bg-[rgb(15_23_42/0.82)] active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed before:absolute before:-inset-0.5 before:rounded-full before:content-[''] ${focusRing}`;

/** The "on" state of a field tool: amber disc, navy icon. */
export const matchFieldToolOnStyle =
  `relative inline-flex items-center justify-center w-[40px] h-[40px] shrink-0 rounded-full text-[#0f172a] bg-action transition-colors shadow-[0_6px_12px_-8px_rgb(2_6_23/0.7)] active:scale-95 before:absolute before:-inset-0.5 before:rounded-full before:content-[''] ${focusRing}`;

/** A field tool's icon. In px, like the button around it. */
export const matchFieldToolIconStyle = 'w-[20px] h-[20px]';

/** A 44px round button inside the control capsule (44, not 48, so five of
 *  them plus the clock fit a 360px phone without the capsule scrolling).
 *  Sized in px, not rem: at 150 % text the rem sizes grew to 66px and pushed
 *  Taktiikkataulu and Valikko out of the capsule at 360px (review C2). */
export const matchCapsuleButtonStyle =
  `inline-flex items-center justify-center w-[44px] h-[44px] shrink-0 rounded-full text-white bg-white/[0.07] transition-colors hover:bg-white/[0.12] active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed ${focusRing}`;
