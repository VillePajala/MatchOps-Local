/**
 * Supabase Database Types
 *
 * AUTO-GENERATED from Supabase project: matchops-staging (hwcqpvvqnmetjrwvzlfr)
 * Generated: 2026-02-07
 *
 * To regenerate:
 *   npx supabase gen types typescript --project-id hwcqpvvqnmetjrwvzlfr > src/types/supabase.ts
 *
 * Or use the MCP tool: generate_typescript_types
 *
 * @module types/supabase
 */

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.1"
  }
  public: {
    Tables: {
      active_time_records: {
        Row: {
          age_group: string | null
          blocks: Json
          created_at: string
          edited_at: string | null
          ended_at: string
          id: string
          measure_edited_at: string | null
          original: Json | null
          pauses: Json
          planned_minutes: number | null
          session_id: string | null
          source: string
          started_at: string
          team_id: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          age_group?: string | null
          blocks?: Json
          created_at?: string
          edited_at?: string | null
          ended_at: string
          id: string
          measure_edited_at?: string | null
          original?: Json | null
          pauses?: Json
          planned_minutes?: number | null
          session_id?: string | null
          source?: string
          started_at: string
          team_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          age_group?: string | null
          blocks?: Json
          created_at?: string
          edited_at?: string | null
          ended_at?: string
          id?: string
          measure_edited_at?: string | null
          original?: Json | null
          pauses?: Json
          planned_minutes?: number | null
          session_id?: string | null
          source?: string
          started_at?: string
          team_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      // Migration 064. Clients can only SELECT their own rows (no write grant/policy).
      account_features: {
        Row: {
          created_at: string
          enabled: boolean
          feature: string
          user_id: string
        }
        Insert: {
          created_at?: string
          enabled?: boolean
          feature: string
          user_id: string
        }
        Update: {
          created_at?: string
          enabled?: boolean
          feature?: string
          user_id?: string
        }
        Relationships: []
      }
      club_members: {
        Row: {
          club_id: string
          created_at: string
          role: string
          user_id: string
          verified_by: string | null
          verified_note: string | null
        }
        Insert: {
          club_id: string
          created_at?: string
          role?: string
          user_id: string
          verified_by?: string | null
          verified_note?: string | null
        }
        Update: {
          club_id?: string
          created_at?: string
          role?: string
          user_id?: string
          verified_by?: string | null
          verified_note?: string | null
        }
        Relationships: []
      }
      // Club layer part 4 (migration 075): written by the club-sync job only.
      club_fixtures: {
        Row: {
          club_team_id: string
          taso_match_id: string
          date: string
          time: string | null
          status: string
          is_home: boolean
          opponent_name: string
          venue_name: string | null
          venue_lat: number | null
          venue_lon: number | null
          venue_city: string | null
          competition_type: string
          taso_competition_id: string | null
          competition_name: string | null
          category_name: string | null
          group_name: string | null
          period_count: number | null
          period_min: number | null
          fs_own: number | null
          fs_opp: number | null
          hts_own: number | null
          hts_opp: number | null
          content_hash: string
          updated_at: string
          removed_at: string | null
        }
        Insert: {
          club_team_id?: string
          taso_match_id?: string
          date?: string
          time?: string | null
          status?: string
          is_home?: boolean
          opponent_name?: string
          venue_name?: string | null
          venue_lat?: number | null
          venue_lon?: number | null
          venue_city?: string | null
          competition_type?: string
          taso_competition_id?: string | null
          competition_name?: string | null
          category_name?: string | null
          group_name?: string | null
          period_count?: number | null
          period_min?: number | null
          fs_own?: number | null
          fs_opp?: number | null
          hts_own?: number | null
          hts_opp?: number | null
          content_hash?: string
          updated_at?: string
          removed_at?: string | null
        }
        Update: {
          club_team_id?: string
          taso_match_id?: string
          date?: string
          time?: string | null
          status?: string
          is_home?: boolean
          opponent_name?: string
          venue_name?: string | null
          venue_lat?: number | null
          venue_lon?: number | null
          venue_city?: string | null
          competition_type?: string
          taso_competition_id?: string | null
          competition_name?: string | null
          category_name?: string | null
          group_name?: string | null
          period_count?: number | null
          period_min?: number | null
          fs_own?: number | null
          fs_opp?: number | null
          hts_own?: number | null
          hts_opp?: number | null
          content_hash?: string
          updated_at?: string
          removed_at?: string | null
        }
        Relationships: []
      }
      club_team_players: {
        Row: {
          club_team_id: string
          taso_player_id: string
          first_name: string
          last_name: string
          shirt_number: string | null
          content_hash: string
          updated_at: string
          removed_at: string | null
        }
        Insert: {
          club_team_id?: string
          taso_player_id?: string
          first_name?: string
          last_name?: string
          shirt_number?: string | null
          content_hash?: string
          updated_at?: string
          removed_at?: string | null
        }
        Update: {
          club_team_id?: string
          taso_player_id?: string
          first_name?: string
          last_name?: string
          shirt_number?: string | null
          content_hash?: string
          updated_at?: string
          removed_at?: string | null
        }
        Relationships: []
      }
      club_teams: {
        Row: {
          category_name: string | null
          club_id: string
          created_at: string
          crest_path: string | null
          enabled: boolean
          id: string
          kit_color: string | null
          last_synced_at: string | null
          name: string
          taso_team_id: string | null
        }
        Insert: {
          category_name?: string | null
          club_id: string
          created_at?: string
          crest_path?: string | null
          enabled?: boolean
          id?: string
          kit_color?: string | null
          last_synced_at?: string | null
          name: string
          taso_team_id?: string | null
        }
        Update: {
          category_name?: string | null
          club_id?: string
          created_at?: string
          crest_path?: string | null
          enabled?: boolean
          id?: string
          kit_color?: string | null
          last_synced_at?: string | null
          name?: string
          taso_team_id?: string | null
        }
        Relationships: []
      }
      clubs: {
        Row: {
          created_at: string
          dpa_signed_at: string | null
          dpa_version: string | null
          id: string
          name: string
          status: string
          taso_club_id: string | null
          theme: Json | null
        }
        Insert: {
          created_at?: string
          dpa_signed_at?: string | null
          dpa_version?: string | null
          id?: string
          name: string
          status?: string
          taso_club_id?: string | null
          theme?: Json | null
        }
        Update: {
          created_at?: string
          dpa_signed_at?: string | null
          dpa_version?: string | null
          id?: string
          name?: string
          status?: string
          taso_club_id?: string | null
          theme?: Json | null
        }
        Relationships: []
      }
      drills: {
        Row: {
          age_groups: string[] | null
          age_max: number | null
          age_min: number | null
          category: string
          coaching_points: Json
          created_at: string
          description: string | null
          diagram: Json | null
          duration_minutes: number
          easier: string | null
          edited_at: string | null
          equipment: Json
          focus_tags: string[]
          game_type: string
          harder: string | null
          id: string
          is_favorite: boolean
          name: string
          player_count_max: number | null
          player_count_min: number | null
          points_heading: string | null
          tactical_points: Json | null
          technical_points: Json | null
          source: string
          updated_at: string
          user_id: string
        }
        Insert: {
          age_groups?: string[] | null
          age_max?: number | null
          age_min?: number | null
          category?: string
          coaching_points?: Json
          created_at?: string
          description?: string | null
          diagram?: Json | null
          duration_minutes?: number
          easier?: string | null
          edited_at?: string | null
          equipment?: Json
          focus_tags?: string[]
          game_type?: string
          harder?: string | null
          id: string
          is_favorite?: boolean
          name: string
          player_count_max?: number | null
          player_count_min?: number | null
          points_heading?: string | null
          tactical_points?: Json | null
          technical_points?: Json | null
          source?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          age_groups?: string[] | null
          age_max?: number | null
          age_min?: number | null
          category?: string
          coaching_points?: Json
          created_at?: string
          description?: string | null
          diagram?: Json | null
          duration_minutes?: number
          easier?: string | null
          edited_at?: string | null
          equipment?: Json
          focus_tags?: string[]
          game_type?: string
          harder?: string | null
          id?: string
          is_favorite?: boolean
          name?: string
          player_count_max?: number | null
          player_count_min?: number | null
          points_heading?: string | null
          tactical_points?: Json | null
          technical_points?: Json | null
          source?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      game_events: {
        Row: {
          assister_id: string | null
          created_at: string | null
          entity_id: string | null
          event_type: string
          game_id: string
          id: string
          note_text: string | null
          order_index: number
          period: number | null
          scorer_id: string | null
          source: string | null
          tag: string | null
          ai_meta: Json | null
          time_seconds: number
          user_id: string
        }
        Insert: {
          assister_id?: string | null
          created_at?: string | null
          entity_id?: string | null
          event_type: string
          game_id: string
          id: string
          note_text?: string | null
          order_index: number
          period?: number | null
          scorer_id?: string | null
          source?: string | null
          tag?: string | null
          ai_meta?: Json | null
          time_seconds: number
          user_id: string
        }
        Update: {
          assister_id?: string | null
          created_at?: string | null
          entity_id?: string | null
          event_type?: string
          game_id?: string
          id?: string
          note_text?: string | null
          order_index?: number
          period?: number | null
          scorer_id?: string | null
          source?: string | null
          tag?: string | null
          ai_meta?: Json | null
          time_seconds?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "game_events_game_fkey"
            columns: ["user_id", "game_id"]
            isOneToOne: false
            referencedRelation: "games"
            referencedColumns: ["user_id", "id"]
          },
        ]
      }
      game_players: {
        Row: {
          color: string | null
          created_at: string | null
          game_id: string
          id: string
          is_goalie: boolean | null
          is_selected: boolean | null
          jersey_number: string | null
          nickname: string | null
          notes: string | null
          on_field: boolean | null
          player_id: string
          player_name: string
          received_fair_play_card: boolean | null
          rel_x: number | null
          rel_y: number | null
          user_id: string
        }
        Insert: {
          color?: string | null
          created_at?: string | null
          game_id: string
          id: string
          is_goalie?: boolean | null
          is_selected?: boolean | null
          jersey_number?: string | null
          nickname?: string | null
          notes?: string | null
          on_field?: boolean | null
          player_id: string
          player_name: string
          received_fair_play_card?: boolean | null
          rel_x?: number | null
          rel_y?: number | null
          user_id: string
        }
        Update: {
          color?: string | null
          created_at?: string | null
          game_id?: string
          id?: string
          is_goalie?: boolean | null
          is_selected?: boolean | null
          jersey_number?: string | null
          nickname?: string | null
          notes?: string | null
          on_field?: boolean | null
          player_id?: string
          player_name?: string
          received_fair_play_card?: boolean | null
          rel_x?: number | null
          rel_y?: number | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "game_players_game_fkey"
            columns: ["user_id", "game_id"]
            isOneToOne: false
            referencedRelation: "games"
            referencedColumns: ["user_id", "id"]
          },
        ]
      }
      game_themes: {
        Row: {
          concept_id: string
          game_id: string
          playbook_id: string
          sort: number
          updated_at: string
          user_id: string
        }
        Insert: {
          concept_id: string
          game_id: string
          playbook_id: string
          sort?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          concept_id?: string
          game_id?: string
          playbook_id?: string
          sort?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      game_tactical_data: {
        Row: {
          completed_interval_durations: Json | null
          created_at: string | null
          drawings: Json | null
          game_id: string
          id: string
          last_sub_confirmation_time_seconds: number | null
          opponents: Json | null
          tactical_ball_position: Json | null
          tactical_discs: Json | null
          tactical_drawings: Json | null
          updated_at: string | null
          user_id: string
        }
        Insert: {
          completed_interval_durations?: Json | null
          created_at?: string | null
          drawings?: Json | null
          game_id: string
          id: string
          last_sub_confirmation_time_seconds?: number | null
          opponents?: Json | null
          tactical_ball_position?: Json | null
          tactical_discs?: Json | null
          tactical_drawings?: Json | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          completed_interval_durations?: Json | null
          created_at?: string | null
          drawings?: Json | null
          game_id?: string
          id?: string
          last_sub_confirmation_time_seconds?: number | null
          opponents?: Json | null
          tactical_ball_position?: Json | null
          tactical_discs?: Json | null
          tactical_drawings?: Json | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "game_tactical_data_game_fkey"
            columns: ["user_id", "game_id"]
            isOneToOne: false
            referencedRelation: "games"
            referencedColumns: ["user_id", "id"]
          },
        ]
      }
      games: {
        Row: {
          age_group: string | null
          away_score: number
          captain_id: string | null
          taso_match_id: string | null
          field_number: string | null
          arrival_buffer_minutes: number | null
          location_address: string | null
          location_lat: number | null
          travel_minutes: number | null
          location_lng: number | null
          created_at: string | null
          current_period: number
          custom_league_name: string | null
          demand_factor: number | null
          formation_snap_points: Json | null
          game_date: string
          game_location: string | null
          game_notes: string
          game_notes_ai_meta: Json | null
          game_personnel: string[] | null
          game_status: string
          game_time: string | null
          game_type: string | null
          gender: string | null
          home_or_away: string
          home_score: number
          id: string
          is_played: boolean
          is_friendly: boolean
          league_id: string | null
          number_of_periods: number
          opponent_name: string
          period_duration_minutes: number
          season_id: string | null
          shootout_kicks: Json | null
          player_positions: Json | null
          show_player_names: boolean
          show_position_labels: boolean
          sub_interval_minutes: number | null
          team_id: string | null
          team_name: string
          time_elapsed_in_seconds: number | null
          tournament_id: string | null
          tournament_level: string | null
          tournament_series_id: string | null
          updated_at: string | null
          user_id: string
          version: number
          went_to_overtime: boolean
          extra_time_periods: number
          extra_time_minutes: number | null
          went_to_penalties: boolean
        }
        Insert: {
          age_group?: string | null
          away_score?: number
          captain_id?: string | null
          taso_match_id?: string | null
          field_number?: string | null
          arrival_buffer_minutes?: number | null
          location_address?: string | null
          location_lat?: number | null
          travel_minutes?: number | null
          location_lng?: number | null
          created_at?: string | null
          current_period?: number
          custom_league_name?: string | null
          demand_factor?: number | null
          formation_snap_points?: Json | null
          game_date: string
          game_location?: string | null
          game_notes?: string
          game_notes_ai_meta?: Json | null
          game_personnel?: string[] | null
          game_status?: string
          game_time?: string | null
          game_type?: string | null
          gender?: string | null
          home_or_away?: string
          home_score?: number
          id: string
          is_played?: boolean
          is_friendly?: boolean
          league_id?: string | null
          number_of_periods?: number
          opponent_name: string
          period_duration_minutes?: number
          season_id?: string | null
          shootout_kicks?: Json | null
          player_positions?: Json | null
          show_player_names?: boolean
          show_position_labels?: boolean
          sub_interval_minutes?: number | null
          team_id?: string | null
          team_name: string
          time_elapsed_in_seconds?: number | null
          tournament_id?: string | null
          tournament_level?: string | null
          tournament_series_id?: string | null
          updated_at?: string | null
          user_id: string
          version?: number
          went_to_overtime?: boolean
          extra_time_periods?: number
          extra_time_minutes?: number | null
          went_to_penalties?: boolean
        }
        Update: {
          age_group?: string | null
          away_score?: number
          captain_id?: string | null
          taso_match_id?: string | null
          field_number?: string | null
          arrival_buffer_minutes?: number | null
          location_address?: string | null
          location_lat?: number | null
          travel_minutes?: number | null
          location_lng?: number | null
          created_at?: string | null
          current_period?: number
          custom_league_name?: string | null
          demand_factor?: number | null
          formation_snap_points?: Json | null
          game_date?: string
          game_location?: string | null
          game_notes?: string
          game_notes_ai_meta?: Json | null
          game_personnel?: string[] | null
          game_status?: string
          game_time?: string | null
          game_type?: string | null
          gender?: string | null
          home_or_away?: string
          home_score?: number
          id?: string
          is_played?: boolean
          is_friendly?: boolean
          league_id?: string | null
          number_of_periods?: number
          opponent_name?: string
          period_duration_minutes?: number
          season_id?: string | null
          shootout_kicks?: Json | null
          player_positions?: Json | null
          show_player_names?: boolean
          show_position_labels?: boolean
          sub_interval_minutes?: number | null
          team_id?: string | null
          team_name?: string
          time_elapsed_in_seconds?: number | null
          tournament_id?: string | null
          tournament_level?: string | null
          tournament_series_id?: string | null
          updated_at?: string | null
          user_id?: string
          version?: number
          went_to_overtime?: boolean
          extra_time_periods?: number
          extra_time_minutes?: number | null
          went_to_penalties?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "games_season_fkey"
            columns: ["user_id", "season_id"]
            isOneToOne: false
            referencedRelation: "seasons"
            referencedColumns: ["user_id", "id"]
          },
          {
            foreignKeyName: "games_team_fkey"
            columns: ["user_id", "team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["user_id", "id"]
          },
          {
            foreignKeyName: "games_tournament_fkey"
            columns: ["user_id", "tournament_id"]
            isOneToOne: false
            referencedRelation: "tournaments"
            referencedColumns: ["user_id", "id"]
          },
        ]
      }
      // Migration 089. The coach's own Pelikirja concepts (Omat); own rows only.
      own_concepts: {
        Row: {
          body: Json
          created_at: string
          edited_at: string | null
          format: string
          id: string
          phase: string
          source: string | null
          sport: string | null
          title: string
          updated_at: string
          user_id: string
        }
        Insert: {
          body: Json
          created_at?: string
          edited_at?: string | null
          format: string
          id: string
          phase: string
          source?: string | null
          sport?: string | null
          title: string
          updated_at?: string
          user_id: string
        }
        Update: {
          body?: Json
          created_at?: string
          edited_at?: string | null
          format?: string
          id?: string
          phase?: string
          source?: string | null
          sport?: string | null
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      playbook_access: {
        Row: {
          granted_at: string
          playbook_id: string
          user_id: string
        }
        Insert: {
          granted_at?: string
          playbook_id: string
          user_id: string
        }
        Update: {
          granted_at?: string
          playbook_id?: string
          user_id?: string
        }
        Relationships: []
      }
      playbook_concepts: {
        Row: {
          data: Json
          format: string
          id: string
          phase: string
          playbook_id: string
          sort: number
          updated_at: string
          version: number
        }
        Insert: {
          data: Json
          format: string
          id: string
          phase: string
          playbook_id: string
          sort?: number
          updated_at?: string
          version?: number
        }
        Update: {
          data?: Json
          format?: string
          id?: string
          phase?: string
          playbook_id?: string
          sort?: number
          updated_at?: string
          version?: number
        }
        Relationships: []
      }
      playbooks: {
        Row: {
          created_at: string
          id: string
          name: string
          owner_note: string | null
        }
        Insert: {
          created_at?: string
          id: string
          name: string
          owner_note?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          owner_note?: string | null
        }
        Relationships: []
      }
      playtime_game_subs: {
        Row: {
          game_id: string
          subs: Json
          updated_at: string
          user_id: string
        }
        Insert: {
          game_id: string
          subs?: Json
          updated_at?: string
          user_id: string
        }
        Update: {
          game_id?: string
          subs?: Json
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      playtime_plan_links: {
        Row: {
          game_id: string
          plan_game_id: string
          plan_id: string
          updated_at: string
          user_id: string
        }
        Insert: {
          game_id: string
          plan_game_id: string
          plan_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          game_id?: string
          plan_game_id?: string
          plan_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "playtime_plan_links_plan_fk"
            columns: ["user_id", "plan_id"]
            isOneToOne: false
            referencedRelation: "playtime_plans"
            referencedColumns: ["user_id", "id"]
          },
        ]
      }
      playtime_plans: {
        Row: {
          archived: boolean
          data: Json
          id: string
          name: string
          updated_at: string
          user_id: string
        }
        Insert: {
          archived?: boolean
          data: Json
          id: string
          name?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          archived?: boolean
          data?: Json
          id?: string
          name?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      personnel: {
        Row: {
          certifications: string[] | null
          created_at: string | null
          email: string | null
          id: string
          name: string
          notes: string | null
          phone: string | null
          role: string
          updated_at: string | null
          user_id: string
        }
        Insert: {
          certifications?: string[] | null
          created_at?: string | null
          email?: string | null
          id: string
          name: string
          notes?: string | null
          phone?: string | null
          role?: string
          updated_at?: string | null
          user_id: string
        }
        Update: {
          certifications?: string[] | null
          created_at?: string | null
          email?: string | null
          id?: string
          name?: string
          notes?: string | null
          phone?: string | null
          role?: string
          updated_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      player_adjustments: {
        Row: {
          age_group: string | null
          applied_at: string | null
          assists_delta: number | null
          created_at: string | null
          created_by: string | null
          external_team_name: string | null
          fair_play_cards_delta: number | null
          game_date: string | null
          game_type: string | null
          games_played_delta: number | null
          gender: string | null
          goals_delta: number | null
          home_or_away: string | null
          id: string
          include_in_season_tournament: boolean | null
          note: string | null
          opponent_name: string | null
          player_id: string
          positions: string[] | null
          score_against: number | null
          score_for: number | null
          season_id: string | null
          team_id: string | null
          tournament_id: string | null
          user_id: string
        }
        Insert: {
          age_group?: string | null
          applied_at?: string | null
          assists_delta?: number | null
          created_at?: string | null
          created_by?: string | null
          external_team_name?: string | null
          fair_play_cards_delta?: number | null
          game_date?: string | null
          game_type?: string | null
          games_played_delta?: number | null
          gender?: string | null
          goals_delta?: number | null
          home_or_away?: string | null
          id: string
          include_in_season_tournament?: boolean | null
          note?: string | null
          opponent_name?: string | null
          player_id: string
          positions?: string[] | null
          score_against?: number | null
          score_for?: number | null
          season_id?: string | null
          team_id?: string | null
          tournament_id?: string | null
          user_id: string
        }
        Update: {
          age_group?: string | null
          applied_at?: string | null
          assists_delta?: number | null
          created_at?: string | null
          created_by?: string | null
          external_team_name?: string | null
          fair_play_cards_delta?: number | null
          game_date?: string | null
          game_type?: string | null
          games_played_delta?: number | null
          gender?: string | null
          goals_delta?: number | null
          home_or_away?: string | null
          id?: string
          include_in_season_tournament?: boolean | null
          note?: string | null
          opponent_name?: string | null
          player_id?: string
          positions?: string[] | null
          score_against?: number | null
          score_for?: number | null
          season_id?: string | null
          team_id?: string | null
          tournament_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "player_adjustments_season_fkey"
            columns: ["user_id", "season_id"]
            isOneToOne: false
            referencedRelation: "seasons"
            referencedColumns: ["user_id", "id"]
          },
          {
            foreignKeyName: "player_adjustments_tournament_fkey"
            columns: ["user_id", "tournament_id"]
            isOneToOne: false
            referencedRelation: "tournaments"
            referencedColumns: ["user_id", "id"]
          },
        ]
      }
      player_assessments: {
        Row: {
          awareness: number | null
          courage: number | null
          created_at: number
          created_by: string | null
          creativity: number | null
          decisions: number | null
          duels: number | null
          fair_play: number | null
          game_id: string
          id: string
          impact: number | null
          intensity: number | null
          minutes_played: number | null
          notes: string | null
          overall_rating: number | null
          player_id: string
          slider_scale_version: number | null
          slider_values: Json | null
          teamwork: number | null
          technique: number | null
          user_id: string
        }
        Insert: {
          awareness?: number | null
          courage?: number | null
          created_at: number
          created_by?: string | null
          creativity?: number | null
          decisions?: number | null
          duels?: number | null
          fair_play?: number | null
          game_id: string
          id: string
          impact?: number | null
          intensity?: number | null
          minutes_played?: number | null
          notes?: string | null
          overall_rating?: number | null
          player_id: string
          slider_scale_version?: number | null
          slider_values?: Json | null
          teamwork?: number | null
          technique?: number | null
          user_id: string
        }
        Update: {
          awareness?: number | null
          courage?: number | null
          created_at?: number
          created_by?: string | null
          creativity?: number | null
          decisions?: number | null
          duels?: number | null
          fair_play?: number | null
          game_id?: string
          id?: string
          impact?: number | null
          intensity?: number | null
          minutes_played?: number | null
          notes?: string | null
          overall_rating?: number | null
          player_id?: string
          slider_scale_version?: number | null
          slider_values?: Json | null
          teamwork?: number | null
          technique?: number | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "player_assessments_game_fkey"
            columns: ["user_id", "game_id"]
            isOneToOne: false
            referencedRelation: "games"
            referencedColumns: ["user_id", "id"]
          },
        ]
      }
      players: {
        Row: {
          archived: boolean
          color: string | null
          created_at: string | null
          id: string
          is_goalie: boolean | null
          jersey_number: string | null
          name: string
          nickname: string | null
          notes: string | null
          received_fair_play_card: boolean | null
          updated_at: string | null
          user_id: string
        }
        Insert: {
          archived?: boolean
          color?: string | null
          created_at?: string | null
          id: string
          is_goalie?: boolean | null
          jersey_number?: string | null
          name: string
          nickname?: string | null
          notes?: string | null
          received_fair_play_card?: boolean | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          archived?: boolean
          color?: string | null
          created_at?: string | null
          id?: string
          is_goalie?: boolean | null
          jersey_number?: string | null
          name?: string
          nickname?: string | null
          notes?: string | null
          received_fair_play_card?: boolean | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      seasons: {
        Row: {
          age_group: string | null
          archived: boolean | null
          badge: string | null
          club_season: string | null
          color: string | null
          created_at: string | null
          custom_league_name: string | null
          end_date: string | null
          game_dates: string[] | null
          game_type: string | null
          gender: string | null
          id: string
          league_id: string | null
          location: string | null
          location_address: string | null
          location_lat: number | null
          location_lng: number | null
          name: string
          notes: string | null
          opponents: string[] | null
          period_count: number | null
          period_duration: number | null
          report_text: string | null
          start_date: string | null
          team_placements: Json | null
          updated_at: string | null
          user_id: string
        }
        Insert: {
          age_group?: string | null
          archived?: boolean | null
          badge?: string | null
          club_season?: string | null
          color?: string | null
          created_at?: string | null
          custom_league_name?: string | null
          end_date?: string | null
          game_dates?: string[] | null
          game_type?: string | null
          gender?: string | null
          id: string
          league_id?: string | null
          location?: string | null
          location_address?: string | null
          location_lat?: number | null
          location_lng?: number | null
          name: string
          notes?: string | null
          opponents?: string[] | null
          period_count?: number | null
          period_duration?: number | null
          report_text?: string | null
          start_date?: string | null
          team_placements?: Json | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          age_group?: string | null
          archived?: boolean | null
          badge?: string | null
          club_season?: string | null
          color?: string | null
          created_at?: string | null
          custom_league_name?: string | null
          end_date?: string | null
          game_dates?: string[] | null
          game_type?: string | null
          gender?: string | null
          id?: string
          league_id?: string | null
          location?: string | null
          location_address?: string | null
          location_lat?: number | null
          location_lng?: number | null
          name?: string
          notes?: string | null
          opponents?: string[] | null
          period_count?: number | null
          period_duration?: number | null
          report_text?: string | null
          start_date?: string | null
          team_placements?: Json | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      subscriptions: {
        Row: {
          created_at: string | null
          google_order_id: string | null
          google_purchase_token: string | null
          grace_end: string | null
          id: string
          last_verified_at: string | null
          period_end: string | null
          period_start: string | null
          product_id: string | null
          status: Database["public"]["Enums"]["subscription_status"]
          updated_at: string | null
          user_id: string
        }
        Insert: {
          created_at?: string | null
          google_order_id?: string | null
          google_purchase_token?: string | null
          grace_end?: string | null
          id?: string
          last_verified_at?: string | null
          period_end?: string | null
          period_start?: string | null
          product_id?: string | null
          status?: Database["public"]["Enums"]["subscription_status"]
          updated_at?: string | null
          user_id: string
        }
        Update: {
          created_at?: string | null
          google_order_id?: string | null
          google_purchase_token?: string | null
          grace_end?: string | null
          id?: string
          last_verified_at?: string | null
          period_end?: string | null
          period_start?: string | null
          product_id?: string | null
          status?: Database["public"]["Enums"]["subscription_status"]
          updated_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      team_players: {
        Row: {
          color: string | null
          created_at: string | null
          id: string
          is_goalie: boolean | null
          jersey_number: string | null
          name: string
          nickname: string | null
          notes: string | null
          player_id: string
          received_fair_play_card: boolean | null
          team_id: string
          updated_at: string | null
          user_id: string
        }
        Insert: {
          color?: string | null
          created_at?: string | null
          id: string
          is_goalie?: boolean | null
          jersey_number?: string | null
          name: string
          nickname?: string | null
          notes?: string | null
          player_id: string
          received_fair_play_card?: boolean | null
          team_id: string
          updated_at?: string | null
          user_id: string
        }
        Update: {
          color?: string | null
          created_at?: string | null
          id?: string
          is_goalie?: boolean | null
          jersey_number?: string | null
          name?: string
          nickname?: string | null
          notes?: string | null
          player_id?: string
          received_fair_play_card?: boolean | null
          team_id?: string
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "team_players_team_fkey"
            columns: ["user_id", "team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["user_id", "id"]
          },
        ]
      }
      team_access: {
        Row: {
          club_team_id: string
          granted_at: string
          granted_by: string | null
          source: string
          user_id: string
        }
        Insert: {
          club_team_id: string
          granted_at?: string
          granted_by?: string | null
          source: string
          user_id: string
        }
        Update: {
          club_team_id?: string
          granted_at?: string
          granted_by?: string | null
          source?: string
          user_id?: string
        }
        Relationships: []
      }
      teams: {
        Row: {
          age_group: string | null
          archived: boolean | null
          bound_season_id: string | null
          bound_tournament_id: string | null
          bound_tournament_series_id: string | null
          club_team_id: string | null
          color: string | null
          created_at: string | null
          game_type: string | null
          id: string
          name: string
          notes: string | null
          updated_at: string | null
          user_id: string
        }
        Insert: {
          age_group?: string | null
          archived?: boolean | null
          bound_season_id?: string | null
          bound_tournament_id?: string | null
          bound_tournament_series_id?: string | null
          club_team_id?: string | null
          color?: string | null
          created_at?: string | null
          game_type?: string | null
          id: string
          name: string
          notes?: string | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          age_group?: string | null
          archived?: boolean | null
          bound_season_id?: string | null
          bound_tournament_id?: string | null
          bound_tournament_series_id?: string | null
          club_team_id?: string | null
          color?: string | null
          created_at?: string | null
          game_type?: string | null
          id?: string
          name?: string
          notes?: string | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      tournaments: {
        Row: {
          age_group: string | null
          archived: boolean | null
          awarded_player_id: string | null
          badge: string | null
          club_season: string | null
          color: string | null
          created_at: string | null
          end_date: string | null
          game_dates: string[] | null
          game_type: string | null
          gender: string | null
          id: string
          level: string | null
          location: string | null
          location_address: string | null
          location_lat: number | null
          location_lng: number | null
          name: string
          notes: string | null
          period_count: number | null
          period_duration: number | null
          report_text: string | null
          series: Json | null
          start_date: string | null
          team_placements: Json | null
          updated_at: string | null
          user_id: string
        }
        Insert: {
          age_group?: string | null
          archived?: boolean | null
          awarded_player_id?: string | null
          badge?: string | null
          club_season?: string | null
          color?: string | null
          created_at?: string | null
          end_date?: string | null
          game_dates?: string[] | null
          game_type?: string | null
          gender?: string | null
          id: string
          level?: string | null
          location?: string | null
          location_address?: string | null
          location_lat?: number | null
          location_lng?: number | null
          name: string
          notes?: string | null
          period_count?: number | null
          period_duration?: number | null
          report_text?: string | null
          series?: Json | null
          start_date?: string | null
          team_placements?: Json | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          age_group?: string | null
          archived?: boolean | null
          awarded_player_id?: string | null
          badge?: string | null
          club_season?: string | null
          color?: string | null
          created_at?: string | null
          end_date?: string | null
          game_dates?: string[] | null
          game_type?: string | null
          gender?: string | null
          id?: string
          level?: string | null
          location?: string | null
          location_address?: string | null
          location_lat?: number | null
          location_lng?: number | null
          name?: string
          notes?: string | null
          period_count?: number | null
          period_duration?: number | null
          report_text?: string | null
          series?: Json | null
          start_date?: string | null
          team_placements?: Json | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      training_sessions: {
        Row: {
          attendance: Json
          blocks: Json
          coach_ids: string[]
          created_at: string
          duration_minutes: number | null
          edited_at: string | null
          expected_count: number | null
          id: string
          linked_game_id: string | null
          location: string | null
          next_note: string | null
          season_id: string | null
          session_date: string
          start_time: string | null
          status: string
          team_id: string | null
          theme: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          attendance?: Json
          blocks?: Json
          coach_ids?: string[]
          created_at?: string
          duration_minutes?: number | null
          edited_at?: string | null
          expected_count?: number | null
          id: string
          linked_game_id?: string | null
          location?: string | null
          next_note?: string | null
          season_id?: string | null
          session_date: string
          start_time?: string | null
          status?: string
          team_id?: string | null
          theme?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          attendance?: Json
          blocks?: Json
          coach_ids?: string[]
          created_at?: string
          duration_minutes?: number | null
          edited_at?: string | null
          expected_count?: number | null
          id?: string
          linked_game_id?: string | null
          location?: string | null
          next_note?: string | null
          season_id?: string | null
          session_date?: string
          start_time?: string | null
          status?: string
          team_id?: string | null
          theme?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      user_consents: {
        Row: {
          consent_type: string
          consented_at: string
          created_at: string | null
          id: string
          ip_address: string | null
          policy_version: string
          status: string
          user_agent: string | null
          user_id: string | null
        }
        Insert: {
          consent_type: string
          consented_at?: string
          created_at?: string | null
          id: string
          ip_address?: string | null
          policy_version: string
          status?: string
          user_agent?: string | null
          user_id?: string | null
        }
        Update: {
          consent_type?: string
          consented_at?: string
          created_at?: string | null
          id?: string
          ip_address?: string | null
          policy_version?: string
          status?: string
          user_agent?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      user_settings: {
        Row: {
          club_season_end_date: string | null
          arrival_buffer_minutes: number | null
          assessment_rating_style: string | null
          assessment_template: string | null
          assessments_enabled: boolean | null
          starting_point_address: string | null
          starting_point_lat: number | null
          starting_point_lng: number | null
          starting_point_name: string | null
          known_venues: Json | null
          diagnostics_enabled: boolean | null
          app_layout: string | null
          onboarding_milestones: Json | null
          training_settings: Json | null
          stats_name_style: string | null
          club_season_start_date: string | null
          created_at: string | null
          current_game_id: string | null
          has_configured_season_dates: boolean | null
          has_seen_app_guide: boolean | null
          home_view: string | null
          is_drawing_mode_enabled: boolean | null
          language: string | null
          last_home_team_name: string | null
          updated_at: string | null
          use_demand_correction: boolean | null
          user_id: string
        }
        Insert: {
          club_season_end_date?: string | null
          arrival_buffer_minutes?: number | null
          assessment_rating_style?: string | null
          assessment_template?: string | null
          assessments_enabled?: boolean | null
          starting_point_address?: string | null
          starting_point_lat?: number | null
          starting_point_lng?: number | null
          starting_point_name?: string | null
          known_venues?: Json | null
          diagnostics_enabled?: boolean | null
          app_layout?: string | null
          onboarding_milestones?: Json | null
          training_settings?: Json | null
          stats_name_style?: string | null
          club_season_start_date?: string | null
          created_at?: string | null
          current_game_id?: string | null
          has_configured_season_dates?: boolean | null
          has_seen_app_guide?: boolean | null
          home_view?: string | null
          is_drawing_mode_enabled?: boolean | null
          language?: string | null
          last_home_team_name?: string | null
          updated_at?: string | null
          use_demand_correction?: boolean | null
          user_id: string
        }
        Update: {
          club_season_end_date?: string | null
          arrival_buffer_minutes?: number | null
          assessment_rating_style?: string | null
          assessment_template?: string | null
          assessments_enabled?: boolean | null
          starting_point_address?: string | null
          starting_point_lat?: number | null
          starting_point_lng?: number | null
          starting_point_name?: string | null
          known_venues?: Json | null
          diagnostics_enabled?: boolean | null
          app_layout?: string | null
          onboarding_milestones?: Json | null
          training_settings?: Json | null
          stats_name_style?: string | null
          club_season_start_date?: string | null
          created_at?: string | null
          current_game_id?: string | null
          has_configured_season_dates?: boolean | null
          has_seen_app_guide?: boolean | null
          home_view?: string | null
          is_drawing_mode_enabled?: boolean | null
          language?: string | null
          last_home_team_name?: string | null
          updated_at?: string | null
          use_demand_correction?: boolean | null
          user_id?: string
        }
        Relationships: []
      }
      warmup_plans: {
        Row: {
          created_at: string | null
          id: string
          is_default: boolean | null
          last_modified: string | null
          sections: Json | null
          updated_at: string | null
          user_id: string
          version: number
        }
        Insert: {
          created_at?: string | null
          id: string
          is_default?: boolean | null
          last_modified?: string | null
          sections?: Json | null
          updated_at?: string | null
          user_id: string
          version?: number
        }
        Update: {
          created_at?: string | null
          id?: string
          is_default?: boolean | null
          last_modified?: string | null
          sections?: Json | null
          updated_at?: string | null
          user_id?: string
          version?: number
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      clear_all_user_data: { Args: never; Returns: undefined }
      get_club_coaches: {
        Args: { p_club_id: string }
        Returns: { user_id: string; email: string; name: string | null }[]
      }
      // Club layer part 3 (migration 074): invitations, requests, removal.
      // The write RPCs answer { ok: true, ... } | { ok: false, error: <code> }.
      club_invite_coach: {
        Args: { p_club_team_id: string; p_email: string; p_name?: string | null }
        Returns: Json
      }
      club_cancel_invitation: { Args: { p_invitation_id: string }; Returns: Json }
      club_decide_request: { Args: { p_request_id: string; p_approve: boolean }; Returns: Json }
      club_remove_coach: { Args: { p_club_team_id: string; p_user_id: string }; Returns: Json }
      get_club_taso_status: {
        Args: { p_club_id: string }
        Returns: Json
      }
      // Migration 076: the club event log, newest first (club users only; NULL for others).
      get_club_events: {
        Args: { p_club_id: string; p_limit?: number; p_before?: string }
        Returns: {
          id: string
          at: string
          kind: string
          by_operator: boolean
          by_system: boolean
          actor_name: string | null
          team_name: string | null
          target_name: string | null
          detail: Json | null
        }[]
      }
      get_club_pending: {
        Args: { p_club_id: string }
        Returns: {
          kind: string
          id: string
          club_team_id: string
          email: string | null
          name: string | null
          created_at: string
          expires_at: string | null
        }[]
      }
      get_my_club_invitations: {
        Args: never
        Returns: {
          id: string
          club_id: string
          club_name: string
          club_team_id: string
          team_name: string
          created_at: string
          expires_at: string
        }[]
      }
      respond_club_invitation: { Args: { p_invitation_id: string; p_accept: boolean }; Returns: Json }
      search_join_clubs: { Args: { p_query: string }; Returns: { id: string; name: string }[] }
      get_join_club_teams: {
        Args: { p_club_id: string }
        Returns: {
          id: string
          name: string
          category_name: string | null
          has_access: boolean
          request_pending: boolean
        }[]
      }
      request_team_access: { Args: { p_club_team_id: string }; Returns: Json }
      withdraw_team_access_request: { Args: { p_request_id: string }; Returns: Json }
      get_my_team_access_requests: {
        Args: never
        Returns: { id: string; club_name: string; club_team_id: string; team_name: string; created_at: string }[]
      }
      save_playtime_plan: {
        Args: {
          p_id: string
          p_name: string
          p_archived: boolean
          p_data: Json
          p_updated_at: string
        }
        Returns: boolean
      }
      delete_personnel_cascade: {
        Args: { p_personnel_id: string }
        Returns: boolean
      }
      get_marketing_consent_status: {
        Args: Record<string, never>
        Returns: string | null
      }
      get_subscription_status: {
        Args: never
        Returns: {
          grace_end: string
          is_active: boolean
          period_end: string
          status: Database["public"]["Enums"]["subscription_status"]
        }[]
      }
      get_user_consent: { Args: { p_consent_type: string }; Returns: Json }
      merge_settings_runs: {
        Args: { p_runs: Json }
        Returns: { status: string; runs: Json | null }[]
      }
      record_user_consent: {
        Args: {
          p_consent_type: string
          p_ip_address?: string
          p_policy_version: string
          p_status?: string
          p_user_agent?: string
        }
        Returns: Json
      }
      redeem_playbook_code: { Args: { p_code: string }; Returns: Json }
      revoke_user_consent: {
        Args: {
          p_consent_type: string
          p_ip_address?: string
          p_policy_version: string
          p_user_agent?: string
        }
        Returns: Json
      }
      save_game_with_relations: {
        Args: {
          p_assessments: Json[]
          p_events: Json[]
          p_expected_version?: number
          p_game: Json
          p_players: Json[]
          p_tactical_data: Json
        }
        Returns: number
      }
      set_game_themes: {
        Args: { p_game_id: string; p_themes: Json }
        Returns: undefined
      }
      set_team_roster: {
        Args: { p_roster: Json[]; p_team_id: string }
        Returns: undefined
      }
      upsert_subscription: {
        Args: {
          p_google_order_id?: string
          p_google_purchase_token?: string
          p_grace_end?: string
          p_period_end?: string
          p_period_start?: string
          p_product_id?: string
          p_status: Database["public"]["Enums"]["subscription_status"]
          p_user_id: string
        }
        Returns: {
          created_at: string | null
          google_order_id: string | null
          google_purchase_token: string | null
          grace_end: string | null
          id: string
          last_verified_at: string | null
          period_end: string | null
          period_start: string | null
          product_id: string | null
          status: Database["public"]["Enums"]["subscription_status"]
          updated_at: string | null
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "subscriptions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
    }
    Enums: {
      subscription_status: "none" | "active" | "cancelled" | "grace" | "expired"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      subscription_status: ["none", "active", "cancelled", "grace", "expired"],
    },
  },
} as const
