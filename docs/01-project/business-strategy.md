# Business Strategy Overview

## Purpose
MatchOps Local is designed as a local-first soccer coaching application with potential for future monetization.

## Current Focus
- **Primary Goal**: Provide excellent local-first experience
- **Target Users**: Soccer coaches and team managers
- **Key Features**: Player management, game tracking, statistics, offline functionality

## Business Documentation
For detailed business strategy and monetization planning, see:
- **[Monetization Strategies](../07-business/monetization-strategies.md)** - Canonical monetization strategy and options

## Core Principles
1. **Local-First**: Data stays on user's device by default; optional cloud sync available
2. **Privacy-Focused**: No data collection or tracking in local mode
3. **Transparent Development**: Public roadmap and documentation
4. **User-Centric**: Features driven by actual coaching needs

## Product Family Vision

MatchOps is envisioned as a family of local-first soccer coaching tools, each focused on a specific workflow:

| Product | Purpose | Status |
|---------|---------|--------|
| **MatchOps-Local** | Real-time game tracking, player management, match statistics | Live (Google Play since 2026-06-09, free) |
| ~~MatchOps Practice~~ → **training planner inside MatchOps** | Training session design and planning | Decided 2026-12-03: built as a module of MatchOps, not a separate app - see [training-planner-plan.md](../03-active-plans/training-planner-plan.md) |
| **MatchOps Analyzer** (working title) | Multi-coach data aggregation and team-wide statistics | Concept (see [ADR-003](../05-development/architecture-decisions/ADR-003-data-aggregation-external-tooling.md)) |

### Shared Philosophy

All products in the family share core principles:
- **Local-first**: Data stays on user's device
- **Privacy by design**: No tracking or data collection
- **Offline-capable**: Full functionality without internet
- **Coach-focused**: Built for real sideline/training ground use

### Why Not Separate Products (decision 2026-12-03)

The original idea kept match tracking and practice design as separate products. The owner decided
on 2026-12-03 that the training planner is built **inside MatchOps**: a coach's week is training and
games together, they share the same teams, players and account, and one install is easier for
coaches and clubs. Each activity keeps its own views (match day, training, Pelikirja) on one data
core. The Analyzer remains a separate concept (ADR-003).

## Repository Focus
This repository (MatchOps-Local) holds the MatchOps app, including the training planner (from 2026-12-03). The Analyzer, if built, would be decided separately. Business planning and strategy documents are organized in the `/docs/07-business/` directory to maintain clear separation of concerns.
