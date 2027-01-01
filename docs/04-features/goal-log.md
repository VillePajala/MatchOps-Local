# Goals

**Status**: ✅ Implemented
**Last Updated**: 2027-01-01

## Overview

Detailed logging and editing of goals and game events. Track scorers, assist providers, and goal types.

## Key Components

- `TimerOverlay.tsx` - "Goal for us" and opponent-goal buttons, directly under start/pause
- `QuickGoalSheet.tsx` - Optional "who scored / who assisted" sheet shown after a goal is logged (onboarding v3, D16)
- `GameStatsModal/components/GoalsCard.tsx` + `GoalSheets.tsx` - The "Goals" card of "Finish this game": to see, add, edit and delete goals
- `ClockGoalsSheet.tsx` - The same list in a sheet, opened by a tap on the score (`ScoreButton.tsx`) on the clock or over the pitch: correct or delete a goal during play. No add buttons: the clock has them
- `PlayerNameGrid.tsx` - The name grid of every "who?" question
- `useTimerManagement.ts` (`goalCardActions`) - What the card does to the live match

## Goal Event Data

Goals are `GameEvent`s (`src/types/game.ts`):

```typescript
interface GameEvent {
  id: string;
  type: GameEventType; // 'goal' (ours) | 'opponentGoal' | 'substitution' | 'periodEnd' | 'gameEnd' | 'fairPlayCard' | 'note'
  time: number;        // game clock, seconds
  timeUnknown?: true;  // minute not known; time is then 0 (see below)
  scorerId?: string;   // absent = unknown scorer (counts for the team, no player)
  assisterId?: string;
  // ...note/card-only fields
}
```

There is no goal-type field (penalty, free kick, own goal). An opponent's own goal is our goal with no scorer.

**A goal without a minute** is saved as `time: 0` with `timeUnknown: true`. `game_events.time_seconds` is NOT NULL and the flag is not a column, so the cloud keeps the 0 and a goal at 0 reads back as untimed (`src/utils/goalTiming.ts`). Untimed goals sort last, show a dash, and turn off what needs every minute: the half-time and the extra-time score. The match sheet shows the minutes it knows.

## Features

- **One-tap goal**: "Goal for us" logs the goal and moves the score immediately
- **Optional attribution**: The quick sheet asks for the scorer, then the assister; both can be skipped
- **Opponent goals**: Separate button, logged at once; a second tap within `OPPONENT_GOAL_DOUBLE_TAP_MS` is ignored
- **Double taps**: A tap within `SHEET_DOUBLE_TAP_MS` of a "who?" question or the edit sheet appearing is ignored (`useDoubleTapGuard`), so a double tap never answers the next question, deletes or saves
- **Filling a gap**: In the Goals card, when the score is higher than the logged goals of that side, adding a goal does not raise the score. When they match, it does
- **Undo Support**: Undoing a clock goal also closes the quick sheet. In the card, Undo comes after the last step and takes back exactly that goal; a deleted goal returns to its place with its score

## User Flow

### During Game
1. Tap "Goal for us" on the timer view - goal logged with the clock time
2. Optionally pick the scorer, then the assister (players in this game's squad), or skip
3. For the opponent, tap the opponent-goal button
4. To correct or delete a goal, tap the score

### In "Finish this game"
1. "Goal for us": pick the scorer (the goal is saved at that tap), then the assister; closing means no assist
2. After the match has ended, the scorer sheet also asks for the time; it may be left empty
3. Tap a goal to change its time, scorer or assister, or to delete it
4. "Fix the score" appears when the score and the logged goals differ

## Statistics Integration

- Goal totals shown in Game Stats
- Scorer/assister stats aggregated
- Period-by-period breakdown available
