export const queryKeys = {
  // Global entities (not team-specific, according to plan)
  masterRoster: ['masterRoster'] as const,
  seasons: ['seasons'] as const,
  tournaments: ['tournaments'] as const,
  savedGames: ['savedGames'] as const,
  personnel: ['personnel'] as const,
  personnelDetail: (id: string) => ['personnel', 'detail', id] as const,
  personnelByRole: (role: string) => ['personnel', 'byRole', role] as const,

  // Team-specific entities
  teams: ['teams'] as const,
  teamRoster: (teamId: string) => ['teams', teamId, 'roster'] as const,
  
  // App settings
  appSettingsCurrentGameId: ['appSettingsCurrentGameId'] as const,
  settings: {
    all: ['settings'] as const,
    detail: () => ['settings', 'detail'] as const,
  },

  // Planned playing time per player (derived from plans, links and matches; key + userId)
  plannedMinutes: ['plannedMinutes'] as const,

  // Warm-up plan
  warmupPlan: ['warmupPlan'] as const,

  // Playbook themes of one game (flagged feature; key + userId + gameId)
  gameThemes: ['gameThemes'] as const,

  // Training planner: the coach's own drills (flagged feature; key + userId)
  drills: ['drills'] as const,
  // ...and their training sessions (flagged feature; key + userId)
  trainingSessions: ['trainingSessions'] as const,
  // Aktiivinen aika measurements (flagged feature; key + userId)
  activeTimeRecords: ['activeTimeRecords'] as const,
  // Club layer (flagged, cloud-only; key + userId [+ clubId])
  clubAccess: ['clubAccess'] as const,
  clubCoaches: ['clubCoaches'] as const,
  // Club layer part 3 (migration 074): invitations and access requests
  clubPending: ['clubPending'] as const,
  myClubInvitations: ['myClubInvitations'] as const,
  myTeamAccessRequests: ['myTeamAccessRequests'] as const,
  joinClubSearch: ['joinClubSearch'] as const,
  joinClubTeams: ['joinClubTeams'] as const,
  // Club layer part 4 (migration 075): Taso connection, fixtures, officials suggestion
  clubTasoStatus: ['clubTasoStatus'] as const,
  clubFixtures: ['clubFixtures'] as const,
  clubOfficials: ['clubOfficials'] as const,
  // Club event log (migration 076)
  clubEvents: ['clubEvents'] as const,
  // Club layer part 5 (migration 077): link an own team (own data + Taso roster + stored fixtures)
  clubLinkSource: ['clubLinkSource'] as const,

  // Example for a detail query if needed later:
  // gameById: (gameId: string) => ['games', 'detail', gameId] as const,
}; 