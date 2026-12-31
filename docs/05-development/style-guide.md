# UI Style Guide

How MatchOps looks, and which shared style to use for what. **Last updated**: 2026-12-31

- **Pick from this page; add nothing new.** If nothing here fits, ask the owner before drawing a new look.
- **The code wins.** Shared styles: `src/styles/modalStyles.tsx`. Colours and `s1-*` surfaces: `src/app/globals.css`. When this page and the code differ, fix this page.
- **"Coming in step N"** = agreed, but not built yet (visual clean-up plan, the steps in section 3). Until then follow the code around you, and do not build your own version of it.

## 1. Controls

| Need | Use | Notes |
|---|---|---|
| Main action, save/done of a view | `primaryButtonStandardStyle` | Inter bold 16, 48 px. In a bottom bar: `ModalStickyPrimary` |
| Main action inside a card or dialog | `primaryButtonStyle` | Inter semibold 15, 44 px |
| Main action on Home and Treenit cards, and on the field | `primaryButtonLargeStyle` | Inter bold 17, 56 px. `primaryButtonLargeFixedStyle` where the text around it is set in px (Treenit, goal log) |
| Any other action | `secondaryButtonStyle` | Outlined pill |
| Delete, clear, reset | `dangerButtonStyle` | Red tint. Solid red (`dangerConfirmButtonStyle`) only as the last answer in a dialog |
| Text link | `linkStyle` | White with a line. You add the text size and, outside running text, `min-h-11` |
| "Not now", "Skip" | `quietLinkStyle` | Grey with a line |
| One of a few (tabs, sport, home/away) | `segmentTrackStyle` + `segmentStyle` / `segmentSelectedStyle` | Chosen = raised navy, not amber. One long label: `segmentFit*Style`. Text set in px: `segmentFixed*Style` |
| Loose choices (themes, ages, names) | `chipStyle` / `chipSelectedStyle` | Chosen = solid amber |
| Number with minus and plus | `stepperWellStyle` + `stepperButtonStyle`, typed number `stepperInputStyle` | Scores and the match clock: `stepperLargeButtonStyle`, no pill |
| On/off | `ModalSwitch` or `switchInputStyle` | Amber when on |
| Several of many | `checkboxStyle` | Square tick |
| Icon button | `iconButton*Style`; header X: `modalCloseButtonStyle`; sheet X: `BottomSheet` draws it (`wizardCloseButtonStyle`) | 44 px target |
| Text field, select, search | `inputBaseStyle`, `selectStyle`, `searchInputStyle`; in a settings row `inlineFieldStyle` / `inlineSelectStyle` | Label `labelStyle`, hint `fieldHintStyle`, error `fieldErrorStyle` + `inputErrorStyle` |

Rules:
1. **One main button per view or card.** Amber means "the main action" or "chosen", nothing else.
2. **Never add a text size or weight to a `primaryButton*Style`.** Tailwind decides which class wins, not the order you write them. Pick another size from the table. Width and margins are yours to add.
3. **An unavailable main button is grey**, never dimmed amber (`.s1-primary` does this by itself).
4. **A class that must beat one inside a shared style needs `!`** (`px-3!`).

## 2. Surfaces, text, colours

| Need | Use |
|---|---|
| Full page | `ModalContainer`, `CollapsibleModalHeader`, `ScrollableContent`, `modalStickyBarStyle` |
| Page top | `CollapsibleModalHeader`: back or close on the left, title, up to two round buttons on the right. `closeAlways` shows the X on every phone. The only other top is a picture's: dark glass buttons on the picture (`DrillDetailView`) |
| Card | `cardStyle`; list `groupedListStyle` + `listRowStyle`; rows in a card `itemRowStyle`. A card never holds cards |
| Question or small dialog | `dialogContainerStyle`, `dialogTitleStyle`, `dialogBodyStyle`; yes/no questions: `ConfirmationModal`. Its red box is for a real loss; `warningTone="note"` for anything that can be undone |
| Buttons of a dialog | `dialogActionsStyle` on the row, cancel first in the code. Equal halves; when a label is long they stack, the action on top, cancel at the bottom |
| Row menu | `popoverMenuStyle` + `popoverItemStyle` |
| Boxes | `warningBoxStyle`, `errorBoxStyle`, `successBoxStyle`, `infoBoxStyle` |
| Empty or failed view | `EmptyCard`, `FailedCard` (`components/StateCards.tsx`), see below |
| Notice on Home (update, backup...) | `NoticeCard` through `HomeNotices` (`noticeStore.ts`): in the page flow, one card at a time. No new floating notices |
| Match score | `formatScore`, `formatTeams` (`utils/gameResult.ts`), `HomeAwayMark`: home team first, always |
| Full page with one message (crash, reloading) | `MessagePage` + `messageButtonClass`, `MessageSpinner` (`components/MessagePage.tsx`): wordmark, title, text, full-width buttons. `global-error.tsx` and `public/offline.*` draw the same layout themselves: they must work without the app's files |
| Bottom sheet | `BottomSheet` (`src/components/BottomSheet.tsx`), for every new sheet (the club and playbook sheets, switched off, still draw their own). No grab handle (nothing can be dragged). `phoneBack` says what answers the phone's back; what else closes it is set per sheet and tested in `matchSheets.test.tsx`. X on every sheet or only where there was one: `SHEET_CLOSE_BUTTON`. Only the install question (`InstallPrompt`) draws its own box: it is an `alertdialog` that a tap outside must not close |
| Backdrop and stacking | `MODAL_BACKDROP`, `MODAL_BACKDROP_BLOCKING` (on top of another view), `Z_LAYER` |

- **Empty, loading and failed are three states.** Loading: one "Ladataan..." line. `EmptyCard` only when the data was read and there is none: what will be here, plus the one next action if the app has it (then not in the header too). `quiet` for "nothing matches", with a button that clears the search or filters. `FailedCard` when it could not be read: what failed and what to do, never the technical error. `plain` inside a card or sheet.
- **Fonts:** Barlow Condensed (`font-display`) for page titles, names of things and big digits. Inter (`font-ui`) for everything else, buttons included.
- **Text:** page title `titleStyle` / `titleStyleFor` (one size; one step down only for a word of 18+ letters); label over a group `sectionLabelStyle`; help text `subtextStyle`.
- **Colours:** use the tokens, never stock Tailwind colours (`slate-`, `indigo-`, `amber-`). `ink` / `ink-2` / `ink-3` text, `carbon` / `surface` / `surface-2` backgrounds, `action` amber. `win` green and `loss` red mean results; red also removal and errors. Sky blue means breaks and water.
- **Corners:** card 22, sheet 24, inner box and menu 16, field 14, buttons and chips fully round.
- **Large text:** everything must work at 360 px width and at 150 % text size. Touch targets are at least 44 px.

## 3. Coming

| Step | What | Until then |
|---|---|---|
| 13 | Two heading levels, one amber, one error red, four corner sizes, one icon per action, 12 px as the smallest text to read | Follow section 2 in new code |

## 4. Different on purpose

Owner decisions. Do not "fix" these:

- "Kumoa" in a toast is an amber link.
- Chosen chips are solid amber, while a chosen segment is raised navy.
- No X on full pages where the phone has its own back (Android app, mobile browser): `useModalCloseVisible`.
- The bottom bar's button is 48 px, not 56.
- Match start button 64 px; full amber cue screens in station practice; "Maali meille" white; "Vastustaja +1" red.
- Drill cards and pictures have 5 px corners.
- The match pitch, the substitutes' side rail and their light blue discs.
- Planner colours from green to red are a scale. The drawing board has its own compact panels.
- Treenit shows nobody as present until marked.

## 5. What guards this

**Lint** (`npm run lint`, also in CI): `custom-hooks/no-new-control-variant` stops a new hand-written main button, segment, text link or plus/minus outside `modalStyles.tsx`.

- Old ones are counted per file in `eslint/visual-ceilings.mjs`. **The numbers only go down.** If lint says there are fewer than the ceiling, lower the number. Never raise it: use the shared style.
- It reads class names in `.ts`/`.tsx`. It does not see CSS files, a lookalike built from other classes, or one old variant swapped for a new one in the same file.

**Pictures** (`npm run test:visual`): key screens at 360 and 412 px. See [e2e-guide.md](../06-testing/e2e-guide.md), "Visual regression and layout checks".

## 6. Texts

All text goes through `t()` with keys in `public/locales/{fi,en}/common.json`. Check Finnish first: its words are longer.
