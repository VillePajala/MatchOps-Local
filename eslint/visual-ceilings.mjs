/**
 * How many hand-written looks of each shared control a file still has: the
 * ceilings of the lint rule "custom-hooks/no-new-control-variant"
 * (visual-variant-rule.mjs). A file that is not listed has 0.
 *
 * These numbers only go DOWN. When lint says a file has fewer than its ceiling,
 * lower the number (or delete the line). Never raise one to get a new variant
 * through: use the shared style (docs/05-development/style-guide.md).
 * A renamed file takes its number with it.
 */
export const VISUAL_CEILINGS = {
  // Old ones to move over when the file is next worked on. Meant to stay: the 64 px match start
  // (TimerOverlay, owner) and the round amber "+" and picked-chip fills, which have no shared style yet.
  mainButton: {
    "src/app/not-found.tsx": 1,
    "src/club/ClubAdminView.tsx": 1,
    "src/club/ClubInvitationsCard.tsx": 1,
    "src/club/ClubJoinView.tsx": 1,
    "src/club/ClubLinkTeamView.tsx": 3,
    "src/club/ClubSheets.tsx": 2,
    "src/club/ClubTasoSection.tsx": 2,
    "src/components/CloudSyncSection.tsx": 1,
    "src/components/ControlBar.tsx": 1,
    "src/components/PlayerNotesSummaryCard.tsx": 1,
    "src/components/PlayerSelectionSection.tsx": 1,
    "src/components/TimerOverlay.tsx": 2,
    "src/playbook/GameThemesControl.tsx": 1,
    "src/playbook/PlaybookCodeSheet.tsx": 2,
    "src/playbook/PlaybookLibrary.tsx": 2,
    "src/playbook/PlaybookPresentation.tsx": 1,
    "src/training/AiRowFunnel.tsx": 2,
    "src/training/DrillDiagramBoard.tsx": 1,
    "src/training/DrillDiagramEditor.tsx": 2,
    "src/training/DrillLibrary.tsx": 1,
    "src/training/DrillSketchSheet.tsx": 2,
    "src/training/GroupsEditor.tsx": 3,
    "src/training/SessionBlocks.tsx": 1,
    "src/training/TrainingHomePanel.tsx": 1,
    "src/training/TreenitIntroSheet.tsx": 1,
  },
  // The FI/EN switches on the start pages, picture tiles and filter pills.
  segment: {
    "src/components/FieldToolsPanel.tsx": 1,
    "src/components/LoginScreen.tsx": 1,
    "src/components/PlayerStatsView.tsx": 4,
    "src/components/PlaytimePlannerModal.tsx": 1,
    "src/components/SetupWizard.tsx": 1,
    "src/components/StartScreen.tsx": 1,
    "src/components/WelcomeScreen.tsx": 1,
    "src/playbook/PlaybookLibrary.tsx": 1,
  },
  // Legal pages, club and playbook views, and tappable names with a line under them.
  textLink: {
    "src/app/privacy-policy/PrivacyPolicyClient.tsx": 1,
    "src/app/terms/TermsOfServiceClient.tsx": 1,
    "src/app/voice-notes/VoiceNotesInfoClient.tsx": 1,
    "src/club/ClubEventsSection.tsx": 1,
    "src/club/ClubTasoSection.tsx": 1,
    "src/components/CompetitionSummaryModal.tsx": 1,
    "src/components/GameSettingsModal.tsx": 1,
    "src/components/GameStatsModal/components/GameInfoCard.tsx": 1,
    "src/components/HomeDashboard.tsx": 4,
    "src/components/HomePlanPrompt.tsx": 1,
    "src/components/LayoutNoticeDialog.tsx": 1,
    "src/components/NewGameSetupModal.tsx": 1,
    "src/components/PlanQuickView.tsx": 2,
    "src/components/RecommendedSetupCard.tsx": 1,
    "src/components/RulesDirectoryModal.tsx": 1,
    "src/components/legal/PrivacyPolicyContent.tsx": 13,
    "src/components/legal/TermsOfServiceContent.tsx": 3,
    "src/training/MeasureEditor.tsx": 2,
    "src/training/RastiRun.tsx": 1,
    "src/training/TrainingHomePanel.tsx": 1,
  },
  // None left (visual step 4): every plus/minus must use the shared style.
  stepper: {},
};
