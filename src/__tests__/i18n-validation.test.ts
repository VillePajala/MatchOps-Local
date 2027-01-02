/**
 * Comprehensive Translation File Validation Tests
 *
 * These tests ensure translation files remain in sync and catch common issues
 * like duplicate keys, missing translations, and structural inconsistencies.
 *
 * @module i18n-validation
 */

import * as fs from 'fs';
import * as path from 'path';

/**
 * Jest 30 removed the global `fail`, so every guard below that "failed" was
 * throwing a ReferenceError instead of reporting what it had actually found -
 * the check still went red, but never said why.
 */
const failWith = (message: string): never => {
  throw new Error(message);
};

// Helper to recursively get all keys from a nested object
function getAllKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  let keys: string[] = [];
  for (const key in obj) {
    const newKey = prefix ? `${prefix}.${key}` : key;
    const value = obj[key];
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      keys = keys.concat(getAllKeys(value as Record<string, unknown>, newKey));
    } else {
      keys.push(newKey);
    }
  }
  return keys;
}

// Helper to get value at a dot-notation path
function getValueAtPath(obj: Record<string, unknown>, path: string): unknown {
  const parts = path.split('.');
  let current: unknown = obj;
  for (const part of parts) {
    if (current && typeof current === 'object' && part in (current as Record<string, unknown>)) {
      current = (current as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return current;
}

// Helper to find duplicate keys in raw JSON content
function findDuplicateTopLevelKeys(content: string): { key: string; lines: number[] }[] {
  const lines = content.split('\n');
  const topLevelPattern = /^  "([^"]+)":\s*\{/;
  const keyOccurrences: Record<string, number[]> = {};

  lines.forEach((line, idx) => {
    const match = line.match(topLevelPattern);
    if (match) {
      const key = match[1];
      if (!keyOccurrences[key]) {
        keyOccurrences[key] = [];
      }
      keyOccurrences[key].push(idx + 1);
    }
  });

  return Object.entries(keyOccurrences)
    .filter(([, occurrences]) => occurrences.length > 1)
    .map(([key, occurrences]) => ({ key, lines: occurrences }));
}

// Load translation files
const localesPath = path.join(process.cwd(), 'public/locales');
const enPath = path.join(localesPath, 'en/common.json');
const fiPath = path.join(localesPath, 'fi/common.json');

describe('Translation File Validation', () => {
  let enContent: string;
  let fiContent: string;
  let en: Record<string, unknown>;
  let fi: Record<string, unknown>;
  let enKeys: string[];
  let fiKeys: string[];

  beforeAll(() => {
    enContent = fs.readFileSync(enPath, 'utf8');
    fiContent = fs.readFileSync(fiPath, 'utf8');
    en = JSON.parse(enContent);
    fi = JSON.parse(fiContent);
    enKeys = getAllKeys(en);
    fiKeys = getAllKeys(fi);
  });

  /**
   * @critical - ruleLinks.json names its translation keys as plain strings and
   * the component casts them with `as TranslationKey`, so the compiler cannot
   * see a typo. i18next would silently fall back to the English fallbackLabel
   * in BOTH locales, which looks like a working screen and is a Finnish user
   * reading English. This is the only place that can catch it.
   */
  /**
   * @critical - the owner read "your own series" in the UI and did not know
   * what it meant. The app's own word is League (EN) / Sarja (FI); Palloliitto's
   * documents say "series", and anyone working from those sources will drift
   * back. A commit claiming to have fixed this shipped with two strings still
   * wrong on the same screen, because the component tests render Finnish
   * fallbacks and can never see the English wording at all.
   */
  describe('Rules screen vocabulary', () => {
    it('never says "series" in English; the app calls them Leagues', () => {
      const rules = (en as { rulesDirectory?: Record<string, string> }).rulesDirectory ?? {};
      const leaked = Object.entries(rules)
        .filter(([, v]) => typeof v === 'string' && /\bseries\b/i.test(v))
        .map(([k, v]) => `${k}: ${v}`);
      expect(leaked).toEqual([]);
    });

    it('uses "sarja" in Finnish, which is the real word', () => {
      const rules = (fi as { rulesDirectory?: Record<string, string> }).rulesDirectory ?? {};
      const joined = Object.values(rules).join(' ').toLowerCase();
      expect(joined).toContain('sarja');
    });
  });

  describe('Rule link translation keys', () => {
    it('every labelKey in ruleLinks.json exists in EN and FI', () => {
      const ruleLinks = JSON.parse(
        fs.readFileSync(path.join(process.cwd(), 'src/config/ruleLinks.json'), 'utf8'),
      ) as { links: { id: string; labelKey: string }[] };

      expect(ruleLinks.links.length).toBeGreaterThan(0);
      for (const link of ruleLinks.links) {
        expect(enKeys).toContain(link.labelKey);
        expect(fiKeys).toContain(link.labelKey);
      }
    });
  });

  describe('JSON Structure', () => {
    it('EN file should be valid JSON', () => {
      expect(() => JSON.parse(enContent)).not.toThrow();
    });

    it('FI file should be valid JSON', () => {
      expect(() => JSON.parse(fiContent)).not.toThrow();
    });

    it('EN file should not have duplicate top-level keys', () => {
      const duplicates = findDuplicateTopLevelKeys(enContent);
      if (duplicates.length > 0) {
        const details = duplicates
          .map((d) => `${d.key} at lines ${d.lines.join(', ')}`)
          .join('; ');
        failWith(`EN file has duplicate keys: ${details}`);
      }
    });

    it('FI file should not have duplicate top-level keys', () => {
      const duplicates = findDuplicateTopLevelKeys(fiContent);
      if (duplicates.length > 0) {
        const details = duplicates
          .map((d) => `${d.key} at lines ${d.lines.join(', ')}`)
          .join('; ');
        failWith(`FI file has duplicate keys: ${details}`);
      }
    });
  });

  describe('Key Parity', () => {
    it('EN and FI files should have the same number of keys', () => {
      expect(enKeys.length).toBe(fiKeys.length);
    });

    it('all EN keys should exist in FI', () => {
      const fiKeySet = new Set(fiKeys);
      const missingInFi = enKeys.filter((k) => !fiKeySet.has(k));

      if (missingInFi.length > 0) {
        failWith(
          `${missingInFi.length} EN keys missing from FI:\n${missingInFi.slice(0, 10).join('\n')}${missingInFi.length > 10 ? `\n... and ${missingInFi.length - 10} more` : ''}`
        );
      }
    });

    it('all FI keys should exist in EN', () => {
      const enKeySet = new Set(enKeys);
      const missingInEn = fiKeys.filter((k) => !enKeySet.has(k));

      if (missingInEn.length > 0) {
        failWith(
          `${missingInEn.length} FI keys missing from EN:\n${missingInEn.slice(0, 10).join('\n')}${missingInEn.length > 10 ? `\n... and ${missingInEn.length - 10} more` : ''}`
        );
      }
    });
  });

  describe('Value Quality', () => {
    it('no empty string values in EN', () => {
      const emptyKeys = enKeys.filter((k) => getValueAtPath(en, k) === '');
      if (emptyKeys.length > 0) {
        failWith(`EN has empty values for: ${emptyKeys.join(', ')}`);
      }
    });

    it('no empty string values in FI', () => {
      const emptyKeys = fiKeys.filter((k) => getValueAtPath(fi, k) === '');
      if (emptyKeys.length > 0) {
        failWith(`FI has empty values for: ${emptyKeys.join(', ')}`);
      }
    });

    /**
     * The placeholder shape that shipped: a key named *Short whose value is the
     * long name with the word "Short" appended, so the player stats table
     * showed English columns reading "Goals Short", "Assists Short", "Total
     * Score Short" and "Avg Points Short" for as long as they had existed.
     * They passed every other check here - not empty, not TODO, present in both
     * languages - because the only thing wrong with them was that nobody had
     * written the abbreviation.
     * @critical
     */
    it('every *Short key is an actual abbreviation', () => {
      const restatesItself = (bundle: unknown, key: string) => {
        const value = getValueAtPath(bundle as never, key);
        return typeof value === 'string' && /\bShort\b/.test(value);
      };
      const notAbbreviated = [...new Set([...enKeys, ...fiKeys])].filter(
        (k) => k.endsWith('Short') && (restatesItself(en, k) || restatesItself(fi, k)),
      );
      if (notAbbreviated.length > 0) {
        failWith(
          `These *Short keys still restate their own name: ${notAbbreviated.join(', ')}`,
        );
      }
    });

    /**
     * A `t('key', 'fallback')` whose fallback disagrees with the shipped
     * English means the source says one thing and the app says another.
     * Harmless to a user - the locale value always wins, and the fallback only
     * appears if the key goes missing - but it made the code unreadable as a
     * record of what the app says, and 147 of them had accumulated. Several
     * were FINNISH text sitting in an English fallback; others named a
     * different thing entirely ("Game Type" in code where the app says "Link
     * to Competition").
     *
     * Skips template-literal keys and multi-line values, which the sweep could
     * not safely rewrite either.
     * @critical
     */
    it('every fallback matches the shipped English', () => {
      const drift: string[] = [];
      const sourceFiles: string[] = [];
      const walk = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(full);
          else if (/\.tsx?$/.test(entry.name) && !entry.name.includes('.test.')) {
            sourceFiles.push(full);
          }
        }
      };
      walk(path.join(process.cwd(), 'src'));

      for (const file of sourceFiles) {
        const src = fs.readFileSync(file, 'utf-8');
        const pattern = /t\(\s*'([\w.]+)'\s*,\s*'((?:[^'\\]|\\.)*)'/g;
        let match: RegExpExecArray | null;
        while ((match = pattern.exec(src)) !== null) {
          const [, key, rawFallback] = match;
          const value = getValueAtPath(en, key);
          if (typeof value !== 'string') continue;
          if (value.includes('\n')) continue;
          // Decode the literal the way JS would. A plain \' unescape is not
          // enough: a source file may write an apostrophe as \u0027, which is
          // correct at runtime but looks like six characters to a text
          // comparison - and reads as drift that is not there.
          let fallback: string;
          try {
            fallback = JSON.parse(`"${rawFallback.replace(/\\'/g, "'").replace(/"/g, '\\"')}"`);
          } catch {
            fallback = rawFallback.replace(/\\'/g, "'");
          }
          if (value !== fallback) {
            drift.push(`${key} (${file.split('/').pop()}): code "${fallback}" vs live "${value}"`);
          }
        }
      }
      if (drift.length > 0) {
        failWith(
          `${drift.length} fallback(s) disagree with en/common.json:\n  ${drift.slice(0, 10).join('\n  ')}`,
        );
      }
    });

    /**
     * A key put together in code, t(`a.b.${x}Singular`), cannot be found by searching for its
     * name, and the fallback hides the miss. Removing unused texts once took two of these along.
     * @critical
     */
    it('every key put together in code can reach a shipped text', () => {
      const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) return e.name === '__tests__' ? [] : walk(full);
        return /\.tsx?$/.test(e.name) && !e.name.includes('.test.') ? [full] : [];
      });
      const built = walk(path.join(process.cwd(), 'src')).flatMap((file) =>
        [...fs.readFileSync(file, 'utf-8').matchAll(/\b(?:t|translate)\(\s*`([\w.]+)\$\{[^`]+?\}([\w.]*)`/g)]
          .map(([, start, end]) => ({ start, end, file: path.basename(file) })));
      expect(built.length).toBeGreaterThan(50);
      const reaches = (keys: string[]) => ({ start, end }: { start: string; end: string }) =>
        keys.some((key) => key.startsWith(start) && key.replace(/_(one|other)$/, '').endsWith(end) && key.length > start.length + end.length);
      for (const keys of [enKeys, fiKeys]) expect(built.filter((b) => !reaches(keys)(b))).toEqual([]);
    });

    it('no TODO/FIXME/TRANSLATE placeholders in EN', () => {
      // Case-SENSITIVE on purpose. A placeholder shouts: "TODO", "TRANSLATE".
      // Matching case-insensitively also caught the ordinary English words, so
      // an app that offers to translate something could never pass this.
      const placeholderPattern = /\b(TODO|FIXME|TRANSLATE|XXX)\b/;
      const badKeys = enKeys.filter((k) => {
        const value = getValueAtPath(en, k);
        return typeof value === 'string' && placeholderPattern.test(value);
      });
      if (badKeys.length > 0) {
        failWith(`EN has placeholder text in: ${badKeys.join(', ')}`);
      }
    });

    it('no TODO/FIXME/TRANSLATE placeholders in FI', () => {
      const placeholderPattern = /\b(TODO|FIXME|TRANSLATE|XXX)\b/;
      const badKeys = fiKeys.filter((k) => {
        const value = getValueAtPath(fi, k);
        return typeof value === 'string' && placeholderPattern.test(value);
      });
      if (badKeys.length > 0) {
        failWith(`FI has placeholder text in: ${badKeys.join(', ')}`);
      }
    });
  });

  describe('Interpolation Variables', () => {
    it('interpolation variables should match between EN and FI', () => {
      const variablePattern = /\{\{(\w+)\}\}/g;
      const mismatches: string[] = [];

      enKeys.forEach((key) => {
        const enValue = getValueAtPath(en, key);
        const fiValue = getValueAtPath(fi, key);

        if (typeof enValue === 'string' && typeof fiValue === 'string') {
          const enVars = new Set([...enValue.matchAll(variablePattern)].map((m) => m[1]));
          const fiVars = new Set([...fiValue.matchAll(variablePattern)].map((m) => m[1]));

          const enOnly = [...enVars].filter((v) => !fiVars.has(v));
          const fiOnly = [...fiVars].filter((v) => !enVars.has(v));

          if (enOnly.length > 0 || fiOnly.length > 0) {
            mismatches.push(
              `${key}: EN has {${[...enVars].join(',')}}, FI has {${[...fiVars].join(',')}}`
            );
          }
        }
      });

      if (mismatches.length > 0) {
        failWith(
          `Interpolation variable mismatches:\n${mismatches.slice(0, 5).join('\n')}${mismatches.length > 5 ? `\n... and ${mismatches.length - 5} more` : ''}`
        );
      }
    });
  });

  describe('Pluralization', () => {
    /** r29 O14: the club card's record line counts games with a real plural (FI "1 peli" / "10 peliä"). */
    it('the club record line pluralises its games in both languages', async () => {
      const { default: i18next } = await import('i18next');
      const load = (lng: string) => JSON.parse(fs.readFileSync(path.join(process.cwd(), 'public/locales', lng, 'common.json'), 'utf8'));
      const inst = i18next.createInstance();
      await inst.init({ lng: 'fi', fallbackLng: false, resources: { fi: { translation: load('fi') }, en: { translation: load('en') } } });
      expect(inst.t('startScreen.clubRecordGames', { count: 1 })).toBe('1 ottelu');
      expect(inst.t('startScreen.clubRecordGames', { count: 10 })).toBe('10 ottelua');
      expect(inst.t('training.run.morePoints', { count: 4 })).toBe('+4 lisää');
      await inst.changeLanguage('en');
      expect(inst.t('startScreen.clubRecordGames', { count: 1 })).toBe('1 game');
      expect(inst.t('startScreen.clubRecordGames', { count: 10 })).toBe('10 games');
    });

    it('pluralization keys should be complete (_one and _other pairs)', () => {
      const pluralSuffixes = ['_zero', '_one', '_two', '_few', '_many', '_other'];
      const incompletePairs: string[] = [];

      enKeys.forEach((key) => {
        pluralSuffixes.forEach((suffix) => {
          if (key.endsWith(suffix)) {
            const baseKey = key.slice(0, -suffix.length);
            // If we have _one, we should have _other (the most common pair)
            if (suffix === '_one') {
              const otherKey = `${baseKey}_other`;
              if (!enKeys.includes(otherKey)) {
                incompletePairs.push(`${key} exists but ${otherKey} is missing`);
              }
            }
          }
        });
      });

      if (incompletePairs.length > 0) {
        failWith(`Incomplete pluralization pairs:\n${incompletePairs.join('\n')}`);
      }
    });
  });

  describe('Consistency Checks', () => {
    it('button labels should be consistent (Save vs Save Changes)', () => {
      // This is a sample consistency check - adjust based on your conventions
      const saveKeys = enKeys.filter((k) => k.toLowerCase().includes('save'));
      // Just ensure they exist - specific consistency rules can be added
      expect(saveKeys.length).toBeGreaterThan(0);
    });

    it('modal titles should follow naming convention', () => {
      const modalTitleKeys = enKeys.filter(
        (k) => k.includes('Modal.title') || k.includes('Modal.createTitle')
      );
      // Ensure modal title keys exist
      expect(modalTitleKeys.length).toBeGreaterThan(0);
    });
  });

  describe('Snapshot', () => {
    it('EN key count should match expected (update snapshot if intentional)', () => {
      // Update this number when intentionally adding/removing keys
      // Billing Phases 5-6: Subscription context + warning banner + Play Billing keys
      // Desktop registration block: auth + premium + startScreen keys
      // Account-Subscription Separation Model: subscription/welcome keys
      // Security fixes: signOut, manageSubscription, switchedToLocal keys
      // Robustness fixes: playBilling restore functionality keys
      // Migration wizard trigger fix: importLocalData + subscriptionSuccess keys
      // Local-first sync UI: syncStatus + syncDetails keys (Phase 6)
      // Mode switching: pendingSync warning keys (Phase 7)
      // CloudSync error differentiation: clearNetworkError, clearAuthError, signOutNetworkError (Phase 8)
      // Sync status paused state: paused, pausedTitle (Phase 8)
      // Page toast translations: 18 keys for page.tsx and useGameOrchestration.ts toasts
      // Legacy migration keys: legacyDataMigrated, legacyMigrationFailed (Step 8)
      // Legacy migration pluralization: legacyDataMigrated_one, legacyDataMigrated_other (Step 8)
      // Cloud hydration keys: dataLoadedFromCloud, failedToLoadCloudData, partialSyncComplete, genericError (Timestamp Conflict Resolution)
      // Auth timeout UI: connectionTimeout, connectionTimeoutDesc, tryAgain, useLocalModeInstead, plus 2 additional keys
      // Reset functionality: resync + factory reset keys for cloud mode (8 settingsModal + 5 page keys)
      // Entity deletion integrity: entityType (3 keys) + deleteBlocked (8 keys)
      // Import loading overlay: restoring, restoringTitle, restoringDescription, deleteDescriptionAccount (settingsModal)
      // Migration wizard simplified: syncDescription, notNow, syncToCloud, loadDataFailed, canRetryOrCancel, dataIsSafe, errorGeneric, syncFailedUnknown (migration)
      // Common keys: done, retry
      // Sync details: resume, pause, resumeTitle, pauseTitle, pausedWarning, cloudNotConnected
      // Multi-tab prevention: alreadyOpen, alreadyOpenDesc
      // Previous (batch/full-app-line: -2, noNumber and recap goals/assists out, goalsAssists in; now 3656): 2055 → ... → 2282 → 2323 → 2372 → 2418 → 2419 → 2420 → 2421 → 2442
      // Settings feedback: friendly email path plus copyable app info
      // Goal log source of truth: unknownScorer, scoreMismatch, recalculateScoreButton,
      // recalculateScoreTitle, recalculateScoreConfirm, recalculateConfirmButton (+6)
      // plus export.unknownScorer (+1)
      // +2: deleteAccountKeepDataHint, deleteAccountExportButton (delete-account export affordance)
      // +13: settingsModal.restorePoints.* (Data Safety Layer 1 restore-point UI)
      // +3: backupReminder.* (Data Safety Layer 2 off-device backup reminder banner)
      // +1: fullBackup.exportDownloaded (clear "saved to Downloads" message on download fallback)
      // +1: assessmentMetrics set A (6 new ids added, 5 legacy removed = net +1)
      // +5: assessmentScale.level1..5 (5-level developmental word scale)
      // +6: settingsModal assessment rating-style toggle (label, hint, 3 options, save error)
      // +8: development view - recency toggle (2), focus/strengths (2), assessmentTrend.* (4)
      // +2: development radar legend (radarNow, radarBaseline)
      // +2: planner UI rounds - playtimePlanner.lineup.autoFill, playtimePlanner.balance.gameShort
      //     (part of the count baseline above; listed for completeness - PR #650 review nit)
      // +10: gameSettingsModal.reapplyPlan.* (Planner Phase 3.3 re-apply-plan button/confirm/toasts)
      // +5: playtimePlanner.overview.* bulk re-apply (Planner Phase 3.4 update-linked-games)
      // +1: playtimePlanner.overview.reapplyDonePartial (bulk partial-failure toast, PR #650 review)
      // +13: Batch C - _one/_other plural pairs for 7 planner/reapply count strings (+7),
      //      ConfirmationModal titles/labels/warning for plan delete + bulk re-apply (+4),
      //      playtimePlanner.gkShort (+1), playtimePlanner.subs.rowInOut (+1)
      // +1: playtimePlanner.lineup.gameTabs (game tab strip aria-label - 1-tap game switching)
      // +10: plan roster editing (overview.editPlayers + playtimePlanner.players.* - Phase 4)
      // +1: playtimePlanner.lineup.fairnessStrip (worst-first totals strip in the lineup view)
      // +1 net: sub bottom sheet (+5: lineup.subAction, lineup.notInGame, subs.addHint,
      //         subSheet.title, subSheet.halftime; -4: the old dropdown form's
      //         subs.slotLabel/choose/add/noSlots)
      // +7 net: minutes-view redesign (+8: balance zeroMinutes pair, spreadLabel/Detail,
      //         gkLabel/Detail, focusDelta, focusOnShare; -1: notPlaying, absorbed by
      //         the zero-minutes warning)
      // +6: playtimePlanner.overview.suggest* (fair-lineup generator button/confirm/toast)
      // +1: playtimePlanner.overview.gridButton (all-games-side-by-side view)
      // +3 net: plan-manager flow (+4: manager.title/new/meta, lineup.gameName;
      //         -1: versions.switchLabel, dropdown replaced by the manager)
      // -1: playtimePlanner.setup.teamHint (explanatory text under team select removed)
      // +1 net: overview composition rework (+3: overview.notCounted,
      //         lineup.includedToggle/excludedToggle - include dot on game tabs;
      //         -2: overview.included checkbox, overview.rosterSummary - replaced
      //         by roster checkboxes and tab dots)
      // +5: manager 3-dot menu + archive (manager.actions/archive/unarchive/
      //     archivedBadge/showArchived)
      // +4: overview format editor (overview.addGame/removeGame/
      //     trimConfirmTitle/trimConfirmMessage - post-creation plan editing)
      // +1 then -1: lineup.renameGame (pencil rename, superseded same day by
      //     the tap-editable game name in the header)
      // +2 net: tabs restructure (+7: tabs.games/minutes/plan,
      //     lineup.viewToggle/viewSingle/viewGrid, players.replaceTitle;
      //     -5: balance.view, overview.gridButton/editPlayers,
      //     players.title/addHeading - hub buttons replaced by peer tabs)
      // -3 net: field polish (+1 subSheet.existing - in-sheet sub removal;
      //     -4: lineup.hint/pickForSlot/viewToggle, subs.addHint -
      //     instruction copy removed, toggle became one icon button)
      // +2: lineup.noPlayers (zero-player empty state) + loadError (initial
      //     load-failure toast) - review batch B
      // +1: lineup.absentHeading (per-game availability chips)
      // -1 net: review round (+1 lineup.benchEmptyAbsent; -2 dead keys
      //     lineup.benchHeading, overview.newPlan)
      // +2: balance.sitsOut_one/_other (zero-minutes warning split: red = no
      //     minutes ANYWHERE, amber = sits out a full game but plays elsewhere)
      // -3/+2 net -1: menu groups regrouped by scope (two-level restructure
      //     PR 0.1): gameManagement/setupConfig/analysisTools -> thisMatch/teamAndApp
      // +1: controlBar.teamStats (PR 0.2: stats menu entry split match vs team)
      // +5: startScreen.homeTabs/tabGames/tabTeam/tabSeasons/tabStats (PR 1.2:
      //     the Home shell's club-level tab bar)
      // +2: startScreen.resumeCard/savedGames (PR 1.3: the Pelit front page)
      // -3: startScreen.continue/loadGame/viewStats orphaned by the front-page
      //     rebuild (old Continue / Load Game / Statistics buttons removed)
      // +3: startScreen.rowPlayers/rowTeams/rowPersonnel (1.3b: Team tab panel)
      // +5: startScreen.rowTraining + gearTitle/gearBackup/gearAccount/gearRules
      //     (PR 1.4: the gear bucket)
      // -5: startScreen footer keys orphaned by the gear bucket (usingLocal
      //     Storage/signedInAs/existingSubscriber/newToCloud/getAndroidApp)
      // +1: startScreen.tasoLink (Taso promoted to the games tab - game-day tool)
      // +5: the pitch is its own field (migration 047) -
      //     newGameSetupModal + gameSettingsModal fieldNumberLabel/Placeholder,
      //     and gameStatsModal.openInMaps for the venue's map link. The venue
      //     had to stop carrying "TN 2" before a map could find it.
      // +1: common.checkOnMap - the same link offered while the venue is still
      //     being typed, which is the only moment it is cheap to correct.
      // +1: venueInput.pinned - the pin that says this location is a real place
      //     with coordinates rather than a string a map has to guess at.
      // +2: startScreen/controlBar.driveToVenue - the directions shortcut on the
      //     front page and in the match menu, so a pinned venue is one tap from
      //     where the coach already is rather than buried in the match report.
      // +1: venueInput.searching - Photon can take a second or more, and a field
      //     that looks inert gets typed over, cancelling the request being waited on.
      // +5: the next-match slot - dashNextMatch/dashToday/dashTomorrow/dashInDays
      //     for the fixture card's countdown, and dashUpcoming for the strip
      //     toggle. A fixture created days ahead had been stored and shown nowhere.
      // +1: venueInput.noMatches - a silent empty result reads as a broken field.
      //     OSM knows venues by their real names, not their sponsors, so "no
      //     matches" is a normal answer that has to be said out loud.
      // +9: planner rotations & swaps (subs.inGameGroup, lineup.swapAction,
      //     swapSheet.title/hint/who/withLabel/noTargets, swap.done,
      //     conflicts.row) - any-player subs + whole-game player swap
      // -2 net: direct-manipulation swap replaced the swap sheet (-6:
      //     swapSheet.* + lineup.swapAction; +4: lineup.subStint/
      //     removeSubAction/clearAll/clearedAll)
      // +4: a11y announcements for direct-manipulation edits
      //     (lineup.clearedSlot/movedSub/subPlayerChanged/promotedStarter)
      // +1: lineup.benchLabel (sideline strip heading on the planner field)
      // +6: plan-wide field reset (lineup.clearAllGames + confirm
      //     title/message/warning/label + clearedAllGames announcement)
      // +1: controlBar.home (3.1: the one way back to club scope - menu
      //     "Koti" entry + the top-bar house icon share the label)
      // -17/+1 net -16: 3.1 menu shrink review - dead controlBar keys of the
      //     removed menu entries and the deleted save-before-new chain
      //     (discard, saveAndContinue, saveBeforeNew*, startNewMatch*,
      //     startScreen, loadGame, newGameButton, manage*, rulesDirectory,
      //     backupRestore, signOut); +1 controlBar.backToHome (the top-bar
      //     house icon's own accessible name - distinguishes it from the
      //     menu's "Koti" entry for screen readers)
      // -2: controlBar.menu.teamAndApp/.settings - the section headings of
      //     the menu groups the 3.1 shrink deleted (review round 2 catch)
      // +3: startScreen.rowCompetitions/rowPlayerStats/gearSignOut (3.1b Home
      //     polish: Kaudet & Tilastot become REAL panels with entry rows;
      //     direct sign out in the gear sheet)
      // +2: gameSettingsModal.addToClubRoster(+Placeholder) - the 3.2 roster
      //     bridge: inline club-roster add in the game's player picker
      // +1: gameSettingsModal.addToClubRosterFailed (3.2 review: a failed
      //     club-write must say why nothing happened)
      // -2/+2 net 0: firstGameGuide.startNewGameTip/loadGameTip retired (the
      //     3.1 menu shrink moved those actions Home; final-PR review catch)
      //     -> assessPlayersTip/backHomeTip describe the menu that exists
      // +1: gameSettingsModal.addToClubRosterNickname (walkthrough W1: the
      //     disc shows the nickname - the inline add must capture it)
      // -1: startScreen.rowPlayerStats - W8 replaced the two stats rows with
      //     one row per aggregate tab, reusing gameStatsModal.tabs.* labels
      // +4: startScreen.statsSeason/-Tournament/-Overall/-Player (walkthrough
      //     round 2 R4: the stats rows get their own compound names -
      //     Kausitilastot/Turnaustilastot/Kokonaistilastot/Pelaajatilastot)
      // +1: controlBar.rulesDirectory restored - R6 put Rules back in the
      //     match menu after the 3.1 cleanup had removed the then-dead key
      //     (fi 'Säännöt' was falling back to English)
      // -1: controlBar.stats - the menu's "Match stats" entry was identical
      //     to Game report (same modal, same landing) and was collapsed
      //     (deep-review); aggregate stats live behind "Team stats ->"
      // +8: deep-review i18n batch - keys used in code but missing from BOTH
      //     locales (Finnish users saw English fallbacks): controlBar.
      //     noPlayersForNewGame/openTimer/toggleTacticsBoardShow,
      //     gameStatsModal.noGoals/deleteEventFailed, common.futsal,
      //     gameSettingsModal.errors.seasonUpdateFailed/tournamentUpdateFailed
      // -2: gameStatsModal.tabs.friendlies/.titleFriendlies - the dedicated
      //     friendlies stats tab was removed (overflowed the tab row); friendly
      //     stats stay behind the "include friendlies" toggle
      // Merged master: the planner Balance PRs (#682/#683) added their own keys.
      // -1: seasonTournamentModal.title - orphaned when Kaudet/Turnaukset split
      //     off its own kind-scoped managerTitle; net branch count lands at 2855.
      // -1: auth.errors.passwordTooWeak removed - the 3-of-4 password composition
      //     rule was deleted (funnel Phase 1), so the message is no longer thrown.
      // +7: guidedTour.* keys added (funnel Phase 2 PR1, tour engine).
      // +6: guidedTour.{addPlayers,createTeam,createGame}.* (Phase 2 PR2, Home steps).
      // Onboarding v2 waves (funnel PRs 19-27): setupWizard.* +16, wizard
      //     polish +3 (Add button, plural finishWithCount), startScreen
      //     composition/welcome strip +7, firstVisit.* banners +9,
      //     newGameSetupModal.formationLabel +1 -> running total 2843.
      // +1 net (owner round 4): firstVisit.matchField SPLIT into
      //     matchFieldClock + matchFieldPlace (the inline formation icon
      //     renders between the two halves).
      // +2: gameSettingsModal.formationApply/formationLabel - the Game
      //     Settings Muodostelma block (owner round 4). Lands at 2846.
      // +1: controlBar.formationMenu - the formation picker's accessible name
      //     ('Muodostelmavalikko'), unifying the control's four names (audit
      //     6.1). Lands at 2847.
      // Stats filter panel: the redesigned bar added filters/filtersApply/
      //     filtersClear and dropped the keys only the old control used
      //     (filtersButton, filtersTitle, clearFilters); +1 common.all, which
      //     the Sport/Gender "All" options had been reading from a fallback with
      //     no key behind it (Finnish saw English); -1 common.genderAll, which
      //     only the old control used. Net 0 over master. Lands at 2855.
      // +1: gameStatsModal.friendliesIncluded - the closed filter bar's word for
      //     the friendlies toggle, which moved from the header into the panel.
      // +1: startScreen.dashTeamLabel - the Home team row's caption, now a
      //     dropdown instead of pills. Lands at 2857.
      // Merged master (stats filter bar, friendlies in the panel, Home team row)
      //     into the Kirjuri branch; the count below is the union.
      // +22 voiceNotesInfo.* (the page a coach sends to families), +3 aiSettings
      //     experimental tag, note and family-page link. Lands at 3118.
      // +2: settingsModal.assessmentsEnabledLabel/Hint - the switch that keeps
      //     player assessments off by default (owner, 2026-09-09). Lands at 3120.
      // +13 taso.* - the Taso helper: squad and match report in Taso's order.
      //     Lands at 3133.
      // +3: gameStatsModal.wrapUpGoals/wrapUpScorers/wrapUpNotes - the three
      //     consistency checks in the finish-game checklist. Lands at 3136.
      // +1: gameStatsModal.spineNotesEmpty - a numbered step must never render
      //     empty. Lands at 3137.
      // +15 evidence.* - the player summary (Pelaajakooste). Lands at 3152.
      // +5 noteComposer.* - writing a note about a player by hand, which had
      //     no path at all before. Lands at 3157.
      // +3 noteComposer record keys: the composer can dictate too. Lands at 3160.
      // +1: noteComposer.transcribing - writing out the recording on the spot.
      // +1: gameStatsModal.wrapUpVoiceNotesDone - the recordings row, once the
      //     clips are written out. Lands at 3162.
      // +6 net in evidence.*: the player summary lost teamGames/externalGames/
      //     external/subtitle and gained competitions, the three counted words
      //     in both plural forms, and three section labels. Lands at 3168.
      // +8 game captains: taso.captain (the armband on the Taso lineup),
      //     evidence.captain, four gameSettingsModal.captain* for the picker,
      //     and playerStats.captainGames in both plural forms. Lands at 3178.
      // +1 net in rulesDirectory.*: dropped youthRules (Palloliitto delisted the
      //     Kaikki Pelaa PDF), added futsalFormats and checkedOn. Lands at 3179.
      // +2 formations.4v4.*: Palloliitto moved P/T8-10 futsal to 4v4 from
      //     season 2026-27 and the app had nothing between 3v3 and 5v5.
      //     Lands at 3181.
      // +-0: startScreen.gearRules renamed to rowRules when Rules moved out of
      //     the gear sheet onto the Club tab. Still 3181.
      // +8 rulesDirectory.*: the official game-formats table (title, the
      //     national-default caveat, five column headers, source line), which
      //     turns the screen from a link list into an answer. Lands at 3189.
      // (+1 more on review: formatsFutsalOnly, since the table is futsal-only
      //     and most coaches here play football.) Lands at 3190.
      // +5 rulesDirectory.*: the page now says WHERE each kind of rule lives
      //     (intro, series section + help + link label, rulebooks heading),
      //     because Palloliitto keeps them in three separate places and a
      //     screen that hides that reads as half-finished. Lands at 3195.
      // +8 rulesDirectory.*: the law lookup (title, two sport tabs,
      //     placeholder, no-hits, law/page labels, rights note). Lands at 3203.
      // +2 rulesDirectory.*: openAtPage/pageHint - the page jump is a desktop
      //     PDF-viewer feature, so the screen stops implying it works on a
      //     phone and makes the page number the actionable thing. Lands at 3205.
      // +6 net for the in-app rule viewer: six ruleViewer.* keys, plus
      //     pageHint2 replacing pageHint (one in, one out), now that a law
      //     really does open at its own page. Lands at 3211.
      // +1 ruleViewer.canvasLabel: a canvas is an unnamed graphic to a screen
      //     reader without it. Lands at 3212.
      // +3 net making the formats section contextual: four new keys
      //     (formatsFootballNone/ShowFutsal/AgeLabel/AllAges) less
      //     formatsFutsalOnly, whose job the heading now does. Lands at 3215.
      // +5 Home visual pass: three section labels (People / Coaching / Tools)
      //     that give each tab's stack of rows some structure, plus two
      //     tooltips naming what the season bar's numbers are. Lands at 3220.
      // +6 pluralised Club-tab counts (_one/_other x3): the old form pasted a
      //     number onto a fixed plural noun, so Finnish read "1 joukkuetta".
      //     Lands at 3226.
      // +4 pluralised Kilpailut counts: the same concatenation bug the Club
      //     tab had, missed because that card lives in another component -
      //     Finnish read "1 sarjaa". Lands at 3230.
      // +2 plan <-> game round trip: "this game's plan" in the match menu and
      //     "open the game" in the planner, so the two halves of one match can
      //     reach each other without going back through Home. Lands at 3232.
      // +9 opponentList.*: the teams a competition is played against, listed
      //     once and then picked from a dropdown when creating a game, so the
      //     one free-text field left on that form stops producing "IPS" and
      //     "Ips" as different opponents. Lands at 3241.
      // +2 newGameSetupModal.addOpponentToSeason/opponentAddFailed: adding a
      //     team to the league from the game form itself, because a detour to
      //     the competition manager is how the list stays empty. Lands at 3243.
      // +9 opponentSweep.*: the tool that settles one team written several
      //     ways. Lands at 3252.
      // +1 opponentSweep.appliedListsOnly: a rename can touch only a league's
      //     list, where "Renamed in 0 games" is true and useless. Lands at 3253.
      // +1 fieldTools.togglePlannedSubs: the plan control's tooltip was calling
      //     a key that existed in NO locale file, so it fell back to English
      //     for Finnish users. Lands at 3254.
      // +3 fieldTools.planView*: the plan control is now a three-step cycle
      //     (lineup / planned subs / subs and minutes) and has to name the
      //     state it just became. Lands at 3257.
      // -3 startScreen.group*: the Home tab group headings (People / Coaching
      //     / Tools) are gone. They were 10px, all-caps and tracked out in a
      //     condensed face - three legibility problems stacked - and they
      //     restated a grouping the container edge and gap already made.
      //     Lands at 3254.
      // +2 unifiedTeamModal.kitColorLabel/kitColorNone: teams can finally be
      //     given their kit colour. Team.color was persisted through the types
      //     and both datastores, but the only picker lived in a component
      //     nothing imported - so no team could ever have one. Lands at 3256.
      // +10 unifiedTeamModal.kitColor.*: the swatch names, which are what a
      //     screen reader announces for a row of coloured circles. Lands at 3266.
      // +1 unifiedTeamModal.kitColorCustom: the escape hatch for a club whose
      //     strip is not one of the presets. Lands at 3267.
      // -1 startScreen.dashRecent: the recent-games strip is introduced by the
      //     halfway-line rule alone now. The word restated what the rule
      //     already said. Lands at 3266.
      // -2 startScreen.dashHome/dashAway, +2 startScreen.dashLatestMatch/
      //     dashPlayed: the top card no longer says home or away (the owner's
      //     call - it did not earn its row) and instead names its role, so the
      //     Jatka card can say "Viimeisin" the way the fixture card says
      //     "Seuraava ottelu". Lands at 3342.
      // -1 startScreen.dashPlayed: the Jatka card's action row is gone - it
      //     made the card taller than its slot and restated the eyebrow.
      //     Lands at 3341.
      // +3 startScreen.directions/setStartingPoint/setStartingPointWhy: the
      //     directions button moved into the travel row as a labelled pill,
      //     and a pinned fixture with no departure time now offers to set the
      //     starting point right there. Lands at 3344.
      // -1 startScreen.directions: the pill lost its label - the car sits
      //     alone behind a divider at the row's end. Lands at 3343.
      // -2 startScreen.dashGames/dashGoalDiffTitle: the season bar folded into
      //     the strip header, which keeps the label and the W-D-L only; games
      //     count and goal difference live in Tilastot. Lands at 3341.
      // +12 termsOfService/privacyPolicy.thirdPartyServices.{photon,openai,
      //     palloliitto}*: the terms named four services and the app talks to
      //     seven; the privacy list lacked the AI provider and palloliitto.fi.
      //     Lands at 3353.
      // +1 startScreen.dashLastOpened, -2 dashLatestMatch/dashInProgress: the
      //     Jatka card names what the slot is (the match you last opened)
      //     instead of guessing a state from the clock. Lands at 3352.
      // +4 timerOverlay.plannedSubsEarlier_one/_other/plannedSubsOn/Off,
      //     -3 plannedSubInOut/plannedSubIn/plannedSubDismiss: planned subs
      //     show as one group per moment with no dismiss. Lands at 3376.
      // +3 cloudSync.pendingSync.signOutConsequence/signOutAnyway/signOutSyncFailed:
      //     the sign-out variant of the unsynced-changes warning (review 3.13).
      // +3 fullBackup.cloudUnreachableNothingChanged/cloudPushQueued/cloudPushFailed:
      //     honest cloud-mode restore messages (review 3.16). Lands at 3393.
      // +1 fullBackup.restoreInterruptedRepeat: the cloud may already be cleared. 3394.
      // +1 fullBackup.cloudPushQueued split into _one/_other (singular wording). 3395.
      // +4 timerOverlay End period/End match + confirmations (review 4.31). 3399.
      // +1 export.record (Excel record column, W-D-L, review 5.2). 3400.
      // +1 export.countedInTotals (player export Added Stats, review 5.6). 3401.
      // +1 export.noGamesForPlayer (review 5.7). 3402.
      // +2 opponentSweep.usedIn_one/_other (the key did not exist; review 5.10). 3404.
      // +3 opponentSweep.mergeWarning_one/_other, mergeConfirm (review 7.14). 3407.
      // +1 tournamentDetailsModal.levelInUse (review 7.15). 3408.
      // +5 list empty/no-results texts (review 7.L4; two were used but never existed). 3413.
      // +5 empty/archived texts shared by the lists, -3 the replaced Show Archived
      // pill texts (review 7.L7). 3415.
      // +4 Saved games sort (review 7.L11). 3419.
      // +48 keys used in code but missing from both locales (review 8.2). 3467.
      // +7 auth error messages (review 8.3). 3474.
      // +24: 24 count messages split into _one/_other (review 8.7). 3498.
      // +9 / -1: the "cannot delete" reason and hints built from counts (review 8.8). 3506.
      // +16 extra time (review 11.1). 3522.
      // -2: fieldTools.selectedHint/cancelSelection (match view selection notice removed). 3531.
      // +6 startScreen.club* (Seura club card). 3615.
      // +7 startScreen tab heroes: openGame, dashTileRecord, dashTopScorers, dashGamesWord/dashGoalsWord _one/_other. 3622.
      // +32 privacy 2026-11: policy (+9 -1 IP), terms art. 28 / player data (+16), Settings privacy + field hints (+8). 3657.
      // +1 playerStats.goalsAssistsShort (match log G+A figure, 2026-11-20). 3657.
      // +8 / -2 league & tournament cards: record line (recordGames _one/_other, recordAria,
      //     goalDifference), starts-in chip (startsToday/Tomorrow, startsInDays _one/_other);
      //     statsGames/statsGoals removed (2026-11-21). 3663.
      // +6 / -4 Home "Joukkueet" card (dashTeamsCard, dashHomeAway, dashAtHome, dashAway,
      //     dashNoTeam, dashNoGames); top scorers removed (dashTopScorers, clubTopScorer,
      //     dashGoalsWord _one/_other) (2026-11-21). 3665.
      // +13 Playbook (flagged): startScreen.rowPlaybook/clubPlaybookSub + 11 playbook.* (2026-11-21). 3678.
      // +22 Playbook library: 16 playbook.library.* (steps _one/_other) + 6 playbook.library.phase.*. 3700.
      // +1 playbook.focusMode (Playbook focus mode button). 3701.
      // +21 Playbook game themes: playbook.nextTheme/themeOf + 19 playbook.themes.*. 3722.
      // +18 playbook.previousTheme + 17 playbook.code.* (club code sheet). 3740.
      // +1 playbook.themes.menuItem (match menu "Match themes"). 3741.
      // -3 playbook.themes.choose/themeOne/themesMany (Home next-match themes row removed). 3738.
      // +7 / -6 privacy pass (2026-11-23): labs toasts, typed-only report
      //     copy, support-email processor (4 keys); paid-features terms list,
      //     billing, cancellation and data-after-cancel removed. 3739.
      // Master side (for reference; counted from its own base):
      // (master: privacy pass as above, ending at 3666.)
      // +8: layoutNotice.* (the basic-layout notice dialog)
      // +7 demo prep (2026-11-25): taso.shootout; planner formatSummary and
      //     reapplyDoneNoRoster split into _one/_other; manager.games/players _one/_other. 3681.
      // -2 fieldTools.planViewGhosts/togglePlannedSubs: the planned-sub
      //     ghost view is gone; the plan control toggles Lineup <-> Substitutions
      //     and minutes. 3679.
      // +8: layoutNotice.* (the basic-layout notice dialog). 3674.
      // +38 planCreateGames.* (create games from the match planner, 2026-11-25). 3712.
      // +9 / -5 batch sheet game blocks (count line, headings, summary, optional
      //     hint); planCreateGames.venue and the four HH/MM time placeholders
      //     removed (one native time picker). 3716.
      // +36 planDayReport.* (tournament day report, 2026-11-25). 3757.
      // master: competitionReport -6/+3 (migration 068) and +10 planDayReport.* +20 competitionReport.*. 3784.
      // Merge of feat/pelitapa with master (3784): +73 pelitapa keys. 3857.
      // +2 privacyPolicy.dataWeCollect.featureAccess* (feature / content access records). 3859.
      // Timer sub clarity: timerOverlay.confirmSubButton -> resetSubTimerButton, +plannedSwapOne/Two/Many, showSubTimer, makePlanForGame. 3864.
      // Compact chain cards: +2 playtimePlanner.lineup.chainShowAll_one/_other, +3 playtimePlanner.chainSheet.*. 3869.
      // Demo findings batch: +taso.missingNumbers_one/_other/Fix, +timerOverlay.plannedSubDone, +rulesDirectory.juniorSeriesNote, -playerStats.perGameShort. 3873.
      // Plan report named by the plan: +planDayReport.finishOpen. 3874.
      // Setup flow fixes: +6 startScreen optional steps, +6 playtimePlanner.setup competition/name, -setup.defaultName, +planCreateGames.createAllCount, +4 unifiedTeamModal create-competition. 3898 (after master's 3882).
      // iOS readiness: +playbook.exitFocusMode (focus-mode exit button). 3899.
      // Cloud required for new users: +4 cloudInvite.*, +auth.introWhyAccount. 3904.
      // Planner audit fixes: +playtimePlanner.overview.subTimesAdjusted, +lineup.promoteBlocked/comingOnLabel/comingOnAt/comingOnTitle, +subSheet.replaces. 3910.
      // Self-applying updates: -6 updateBanner install/reload/ready keys, +updateBanner.updatedTitle/okButton, +settingsModal.updateDownloaded. 3907.
      // Training planner foundation: +startScreen.tabTraining, +training.emptyTitle/emptyBody. 3910.
      // Club layer part 2 (Seuran hallinta): +26 clubAdmin.* keys. 3936.
      // Training drill library (part 2): -training.emptyTitle/emptyBody, +92 training.* (panel, drills, diagram, categories). 4000.
      // Drill player count + focus tags: +10 training.focus.*, +14 training.drills.*. 4024.
      // Club layer part 3 (invitations, requests, removal): +62 clubAdmin.invite/remove/pending, clubActions, clubInvite, clubJoin. 4112.
      // Training session builder (part 3): +78 training.* (sessions, blocks, stations, groups, rotation). 4190.
      // Club layer part 4: +68 (clubTaso.* key + sync, clubFixtures.* coach list, clubAdmin.invite.suggestions). 4258.
      // Club event log (076): +28 clubEvents.*. 4286.
      // Training Practice Card (part 4): +26 training.card.*. 4312.
      // Training part 5: +30 training.* (starter drills, warm-up block + row, "Tällä viikolla" strip). 4342.
      // Owner 2026-12-05: +1 training.week.upNext ("Seuraavaksi"). 4343.
      // Club layer part 5 (077): +74 clubLink.* (link an own team, move its history, player/game matching). 4417.
      // Pre-move copy (078): +5 clubLink.copy* ("Lataa kopio"). 4422.
      // Treenit iteration 1 PR 1: +training.week.planTraining, +training.session.placeNew/placeNewLabel/themeChips. 4426.
      // Theme chips capped at 8: +training.session.themesAll/themesFewer. 4428.
      // Treenit iteration 1 PR 2: +64 (training.groups.*, levels.*, saveChoice.*, settings.*, card coach view,
      // session.expected / newDrill / editDrill / addGroups), -11 retired (team choice, free block, stations). 4481.
      // Treenit iteration 1 PR 3 (diagram editor v2): +93 (training.diagram.* tools, layouts, colours, selection
      // panel; training.pointsHeading.*; drills.pointsHeading / descriptionHint), -3 retired ("Coaching points"
      // headings, now the chosen points heading). 4571.
      // Treenit iteration 1 PR 4 (library + sharing): +61 (training.category.finishing/game, training.shelf.*,
      // training.picker.*, training.suggest.*, training.share.*). 4632.
      // Treenit iteration 2 (#18-#21): +training.groups.legacyNote, +training.diagram.fullscreen / fullscreenDone /
      // fullscreenOpen / fullscreenTitle / section.arrows, +training.card.openDiagram, -training.session.addWarmup. 4638.
      // Treenit design review 2026-12-06: +18 (session undo / empty-save / drillsTotal, sessions.drillCount_one/_other,
      // noDrillsYet, retry, flag-off copy *Plain, card.nextShort / editShort, drills.coachingPoints). 4658.
      // Treenit iteration 4 (#25 calendar, #26 practice slots + Home reminder): +17 training.calendar.*,
      // +25 training.slots.*, +5 training.reminder.*, +settings.rowSubSlots; -settings.rowSubPlain and
      // -week.noTraining / noGame / plan / title / upNext (the two-tile strip and its heading are gone,
      // owner 2026-12-07). 4700.
      // Treenit iteration 5 (#28 theme tick list, #29 even split): +training.suggest.matching / noMatches /
      // others / count / tickedCount_one / _other, +training.session.splitEven / splitDone; -training.suggest.slot.*
      // (3), suitsTheme, swap, swapOf, listLabel (the roles and "Vaihda" are gone). 4701.
      // Owner 2026-12-07 on #1170: +training.suggest.inPractice ("jo harjoituksessa"). 4702.
      // #30 competition venue: +competitionVenue.updateGamesTitle / updateGamesMessage_one / _other /
      // gamesUpdateFailed; -tournamentDetailsModal.locationLabel / locationPlaceholder and
      // -seasonDetailsModal.locationLabel / locationPlaceholder (VenueInput labels its own fields). 4702.
      // Treenit #31 (ages, Helpota / Vaikeuta): +training.drills.easier / harder / easierPlaceholder /
      // harderPlaceholder / age / ageAny / ageCustom / ageMinLabel / ageMaxLabel / ageOpen / ageYears,
      // +training.picker.ageFilter / ageAll / agePractice / ageNone. 4719.
      // Competition summary #34: +21 competitionSummary.* (gamesCount _one/_other). 4740.
      // Treenit #33 phases: +13 training.phases.* (label, strip, play, pause, prev, next, frame,
      // frameOf, add, remove, moveEarlier, moveLater, hintFrame). 4753.
      // Treenit route arrows + pen: +7 training.diagram.* (tool.pen, section.draw, penWidth, penThin,
      // penThick, hintPen, hintRoute). 4760.
      // Treenit #35 Luonnostele (AI): +27 training.ai.* (sketch screen, errors, the draft note,
      // dropped_one / _other, showSketch), +aiSettings.drillSketchNote / usageSketches. 4789.
      // Treenit LATER polish: +training.drills.focusHint, +training.share.saveSeveral;
      // -training.session.drillBlock (rows name the drill's type), -training.calendar.title
      // (one "Month · Week · List" control). Net 0: 4807.
      // Treenit release (feature switch, Basic row, first-open card, guide, legal): 4833.
      // Treenit item size: +11 training.diagram.* (size, sizeHint, sizeName.xs / s / m / l, itemSize,
      // itemSizeLess, itemSizeMore, itemSizeReset, itemSizeValue). 4844.
      // Dictation echo guard: +training.ai.dictateTooShort / dictateSilent. 4846.
      // Share per drill: +3 training.share.overview / phase / fromStartRange. 4849.
      // Treenit #35 Luonnostele (AI) "Kuva": +20 training.ai.* (mode, modeDraw, modePhoto, photoIntro,
      // privacyPhoto, draftNotePhoto, note, photo.* x13). 4829.
      // Treenit #35 "Harjoitus kuvasta (AI)": +15 training.aiPlan.* (entry, title, intro, idea,
      // ideaPlaceholder, dictateDone, privacy, create, sending, errorCutOff, errorInvalid, draftNote,
      // counts, leftOut_one / _other). 4844.
      // preview/treenit-all: both above together. 4884.
      // Ottelulehti share style: +4 training.share.phases / kitTitle / kitBody / playersRange. 4888.
      // Words (W, owner 2026-12-10): -1 training.share.filePrefix (a file name is the date, time and theme),
      // +1 training.sessions.noTheme (a list row with no theme). 4888.
      // preview/treenit-all: with the AI funnel (A). 4912.
      // Treenit structure (S, owner 2026-12-10): +3 training.segment.*, +1 training.intro.where,
      // +6 training.newSession.*, +6 training.newDrill.* (the two "+ Uusi" sheets); -1 training.aiPlan.entry,
      // -1 training.drillsRowSub (the photo button and the Harjoitteet row are gone). 4902 on its own;
      // preview/treenit-all with the AI funnel: 4926.
      // + full-screen editor (E, +13 -4). 4935.
      // Planning + sharing (P, owner 2026-12-10): +26 training.equipment.kind.* (13 fixed types, _one / _other),
      // +13 training.equipment.* (unitPlayer, groups, groupsLess, groupsMore, groupsHint, own, unitLabel, unitCount,
      // unitPerPlayer, fromDiagram, manual, reset, resetLabel), +5 drills.focusShowAll, picker.preview,
      // card.tapToEnlarge, session.dragHandle, session.dragHint.
      // preview/treenit-all with P: 4979.
      // Round 2 (owner 2026-12-10): +7 ai.sendingTitle, ai.elapsed, aiPlan.sendingTitle, aiFunnel.progressTitle,
      // equipment.less, equipment.more, session.dragHintOnce; -5 ai.sending, aiPlan.sending, equipment.manual,
      // equipment.reset, diagram.sizeShort. 4981.
      // Round 3 design (Välineet C, editor B + C's selection sheet): +25 (equipment summary/source
      // lines, quick add; the dock groups, the tray, the templates strip, the selection sheet)
      // -14 (the palette, the last-used tool, the old popover and strip words). 4992.
      // Round 4 design A (magnet sheet, start card, zoom; Välineet magnets): +16 (diagram hintSelected, hintZoom,
      // more, moreTitle, moreAside, moreGroup.players/equipment/draw, sheetCollapse, sheetExpand, startTitle,
      // startHint, startBlank, team, zoneRectLong, zoomFit) -12 (diagram group.players/moves/equipment/draw,
      // areaChip, hintMove, layoutShort, trayHintArrow, trayHintPlace, trayMore, trayLess; equipment.ownShort). 4996.
      // r5 HUB (Tapahtumat hero, Tulossa, Näin aloitat steps): +19 (training.hub.* x12, intro eyebrow/step1-3/
      // step1Body-step3Body) -5 (intro body/ok/where, calendar list/modeLabel). 5010.
      // preview/treenit-all: the r5 HUB and the r5 session editor together. 5026.
      // r5 RUN (run mode, end-of-practice summary, held practice): +41 (training.run.* x11, training.summary.* x17,
      // training.past.* x7, card allPresent/attendanceHintUnmarked/notMarked/notMarkedShort/notMarkedTitle, lastNote). 5037.
      // preview/treenit-all: the r5 HUB, the r5 session editor and the r5 run mode together. 5067.
      // r5 session editor (timeline): +22 session.editorTitle, minutesFree, break, fromLibrary, noDrillMinutes,
      // blockMinutesOf, saveShort, settingsTitle, settingsDone, settingsOpen, team, wholeAgeGroup, share, menu,
      // removeMode, removeDone, removingHint, menuEmpty, lastNote, themeNew, addDrillShort, addBreak; -6 session.newTitle,
      // editTitle, minutesLeft, save, drillsTotal, addDrill. 5012.
      // r5 library (Harjoitteet): +41 (detail.*, library.*, drills.pointsHeadingShort and the player stepper labels, library.searchShort). 5052.
      // preview/treenit-all: HUB + session editor + run mode + library together. 5109.
      // Treenit polish: +29 (share.savedPdf/savedImages _one/_other, saveAgain, oneTap; calendar.weekTapHint;
      // ai.costLine, costUnderCent, costCents/costCentsMax _one/_other, details, dictateCostShort; suggest.countQuestion,
      // countHint; slots.periodAlways, periodFromOnly, periodToOnly, daysOffNone, daysOffCount _one/_other;
      // session.menuSplitHint, menuRemoveHint, menuDeleteHint; warmupPlanModal.total, showAll, showLess)
      // -9 (share.readyPdf/readyImages _one/_other, share.save, ai.dictateCost, suggest.count, session.themesAll,
      // session.themesFewer). 5129.
      // Treenit back fix: +3 (run.chipRunning, run.chipFinished, settings.discardBody). 5132.
      // Magnet row (owner r5): -7 (diagram more, moreTitle, moreAside, moreGroup.players/equipment/draw, zoneRectLong). 5125.
      // Merged with master (#1213 departure drive time: +2). 5136.
      // Editor layout r6d: +9 (diagram sizeChipShort, layoutsShort, multiTile, multiExit, selectLongPress, turn90, mirror,
      // turnTooBig, transformGroup). 5145.
      // Player names in statistics (master): +4 settingsModal.statsNameStyle*. 5149.
      // r9 editor menu + phase popover + guide (owner 2026-12-13): +training.diagram.areaField / multiSub / howToDraw /
      // areaShort.full / edge.goal, +8 training.phases.* (frameMenu, duplicate, duplicateSub, duplicateCap, oneNote,
      // earlier, later, removeShort), -training.phases.remove / moveEarlier / moveLater (the old "..." phase rows),
      // +appGuide.drawTitle / newBadge, +24 appGuide.draw.* (12 lines, each a label and a text); Kiinnitys: +snapLabel/Guides/Grid/Off, -grid; r10 Koko ja viivat: +lookChip, linesLabel, linesNote, linesGridNote, linesName.*, appGuide.draw.look(Label), -sizeHint, sizeChip, sizeChipShort. 5194. r11: -training.diagram.startHint (the start card's hint). 5193. r13: library row A2 + sheet B (-source.* 4, -active, -remove; +view.* 3, filterTitle, any, ageUnit, minutesUnit, minutesSegment.* 3, playersFits, summary, clearFilters, closeSearch), area resize (+edge.zoneSelected, hintArea, areaSize, appGuide.draw.area(Label)). 5206. r14: +tool.gate / rebounder / corner_flag, hintLocked, edge.locked, lengthM, lock, orderGroup / Front / Back, equipment.kind rebounder / corner_flag (one, other), appGuide.draw lock / order / gate (+Label); r14 item 6: diagram.gridSizeLabel / Value / Custom / W / H, appGuide.draw.gridSize (+Label). 5233. r15 panels: +diagram.turn90Short / itemMore / orderNone / edge.multiMore, -multiExit / rotateShort. 5235.
      // r17 (owner 2026-12-14): +training.diagram.areaName.eighth, goalSize, goalSizeName.* 3, goalSizeDims.* 3,
      // equipment.kind goal_3x2 / goal_8v8 (one, other). 5238.
      // r18 futsal + Penkki: +training.sport.label / soccer / futsal, diagram.tool.bench, equipment.kind
      // bench / futsal_ball (one, other). 5246.
      // r19 pieces of the pitch + Laji for everyone: +training.diagram.pieceTitle / pieceHint / pieceName,
      // pieceSide.left / right, pieceRow.* 6, appGuide.draw.piece(Label), appGuide.trainingSport. 5260.
      // r20 futsal court size: +training.diagram.courtSizeLabel / courtSizeSmallHall, appGuide.draw.courtSize(Label). 5264.
      // r24: -share.privacy / privacyPlain, +equipment.kind.futsal_goal_one / _other, +diagram.tool.futsalGoal
      // (themeNew -> themeMore and share.other -> back are renames). 5265.
      // Merged with master (Samsung Internet force-dark notice: +samsungDarkNotice.title / body / openInChrome / close). 5269.
      // r25: +treenitIntro.* 12 ("Uutta: Treenit" sheet), +training.session.removedDrill / removedBreak / sameTime,
      // +training.drills.removeFromPractice; -training.session.removeMode / removeDone / removingHint / menuEmpty /
      // menuSplitHint / menuRemoveHint / removed (the ⋯ menu's "Poista harjoitteita" mode and its words). 5278.
      // r27: -training.diagram.previewDraw (the empty card's label is previewDrawShort, "Piirrä harjoite"). 5277.
      // Legal batch 2026-12-17: +legal.provider / errorReportsNotice, +privacySettings.replayLabel / replayHint,
      // +privacyPolicy.dataStorage.localDataItems.assessments / localModeContent, +privacyPolicy.changes.language,
      // +termsOfService.agreement.age / description.finland / intellectualProperty.userContent /
      // entireAgreement.language / dataProcessing.items.transfers;
      // -privacyPolicy.dataWeCollect.errorReportingItems.performance (no performance traces). 5288.
      // r28: +training.video.watch / watchShort / watchTreenit / drawMenuSub, +appGuide.videosTitle / videoSub,
      // +backupRestore.drillsImported_one/_other / trainingSessionsImported_one/_other, +training.hub.startFromTheme,
      // +training.session.deleteMode / deleteModeDone / removeFromPracticeNamed (5302);
      // O8 +training.card.scheduleNow / startFromBeginning. 5304.
      // r29: O9 +training.run.drillEndsAt / morePoints, -training.run.remainingLeft / drillEnds ("→ 19:02");
      // O10 -training.drills.pointsHeading / pointsHeadingShort (no heading choice: the lists are their own);
      // O14 +startScreen.clubRecordLabel / clubRecordGames_one/_other / clubRecordWin / Draw / Loss / clubRecordAria,
      // -startScreen.clubCountPersonnel (the tile reuses rowPersonnel "Taustahenkilöt"). 5308.
      // Merged with master (#1225 update prompt back: -updateBanner.updatedTitle / okButton / dismissButton,
      // +title / updateNowButton / updatingButton / laterButton / notReadyHint). 5310.
      // r30: +fullBackup.invalidFile / newerBackup (a rejected file shows a plain message). 5312.
      // r31: +migration.summary.drills_one/_other / trainingSessions_one/_other (Treenit data in the move summary), +playtimePlans. 5317.
      // Rastit + Aktiivinen aika (owner 2026-12-18): +training.activeTime.* (52), +training.rasti.* (37),
      // +migration.summary.activeTimeRecords_one/_other, +backupRestore.activeTimeRecordsImported_one/_other,
      // +settingsModal.restorePoints.summaryActiveTime_one/_other. 5420.
      // r33: +training.library.showList/showGrid, +training.past.deleteBody/deleteBodyMeasured,
      // +training.suggest.chosenTheme/clearTheme/ownTheme/ownThemePlaceholder, +videoPlayer.title/offline,
      // +startScreen.clubRecordNone, +common.activeTimeCount_one/_other,
      // +privacyPolicy.thirdPartyServices.youtube/youtubeDesc/youtubeLink (16); -startScreen.clubRecordWin/Draw/Loss,
      // -settingsModal.restorePoints.summaryActiveTime_one/_other, -backupRestore.activeTimeRecordsImported_one/_other (7). 5429.
      // r35 batch: +36 (T19 update outcomes 5, T20 rasti selection + set names + the new-set cue + the rasti
      // pause notes + the set views 23, T23/Q3/Q4 measurement copy 7, Valitse poistettavat 1) and -17 (the start
      // question 5, the suggestion 7, rowTitle, autoStart, updateDownloaded, deleteMode, starter.browse). 5448.
      // r35 verifier: +1 (training.rasti.markedEnded, a marking that took an earlier set apart). 5449. Muokkaa mittausta: +51 (training.measureEdit.*). 5500; verifier fixes +3: 5503.
      // T28/T29 "D" (long-press selection + one-row set header): +training.select.* (12), +training.rasti.perRoundValue /
      // minShort / setMenu / setMenuNoTime / unmarkHint / unmarked (6); -training.session.deleteModeSelect / deleteModeDone /
      // removeFromPracticeNamed, -training.rasti.select / selectHint / mark / rotate (7). 5514.
      // Merged with master (Sentry triage storage messages: +8 storageErrors.* (reopenApp, privateMode,
      // unsupportedBrowser, full, blocked, slow, corrupted, unavailable)). 5522.
      // r36 T32 one measurement model: +status.* (8), nextDrill, splitLead/Own/Changes/Planned (7),
      // waitBefore, vibrateHint, openPaused/openWaiting, chipPaused, measureEdit.pause; -pausedLine,
      // rasti.pausedNote, stillPaused, changeTitle, groupsTitle. 5543.
      // r36 owner review: +training.run.addMinute, rasti.startRoundShort, rasti.mineShort. 5546.
      // r36 verifier: +run.chipPausedLate, activeTime.openPausedLate, openWaitingLate (5549).
      // Owner 2026-12-19 "only pauses": -26 pause-kind keys (status.rastiStart/change, split*, waitBefore,
      // measureEdit kind labels), +measureEdit.pauseIn/shortPause (5525).
      // Owner 2026-12-19 "paused or not": -run.chipPausedLate, activeTime.openPausedLate, openWaitingLate,
      // status.waitLate, status.coachLate (5520). Owner "Oma rasti": -rasti.leading (the marked chip). 5519.
      // r37 T39: +activeTime.beginShort (the clock's one-line start button). 5520.
      // r38 A8 (owner): -suggest.countHint (hidden behind the theme sheet's bottom bar). 5519.
      // r38 A16/A17: +rasti.roundsPrefix, markedRounds, markedRoundsDiff, markedEndedTail; -rasti.marked, markedEnded. 5521.
      // r38 B1: +picker.addedRow, addedDone_one, addedDone_other (the picker stays open). 5524.
      // r38 A25: +slots.onSlot, onSlotHint (a slot practice says so instead of the switch). 5526.
      // r38 A27: +session.movedRow (Kumoa after a drag). 5527.
      // D4 match video: +startScreen.matchDayVideo, appGuide.matchDayTitle. 5529.
      // Final review S23: +training.measureEdit.clockPlaceholder ("tt.mm.ss" in FI). 5530.
      // Critical fix batch 2026-12 (+54 net): Kirjaa tulos (afterRecord.*), planned-sub
      // "Tee vaihto" + swap toast, Home planning-first states, roster empty state;
      // removed date-move and head-to-head played keys. The plan share text stays
      // as it was (owner review 2026-12-27). 5584.
      // Plan into matches (plan-visible item 1, +18 net): planner footer
      // planCreateGames.footerMissing/footerCreate_one/_other/footerAllCreated_one/_other/
      // footerStale/footerUpdate_one/_other + fromPlan_one/_other, -countLine_one/_other,
      // -createAll, -createAllCount; Home plan card/row basicHome.planCardLabel,
      // planEditedToday/Yesterday/DaysAgo_one/_other, planCardFacts_one/_other,
      // planCardNote, planRow_one/_other, createMatches, hidePlan. 5602.
      // Plan on the field (plan-visible): +basicHome.openMatch; round 3: -fieldTools.planViewLineup
      // (the switch is one icon button, named by fieldTools.planViewChains). 5602.
      // Round 4: +venueInput.addressNotInTown/similarStreets/otherTowns, +timerOverlay.plannedMoveMadeToast,
      // -field.togglePositionLabels. 5605.
      // +11: planned change can be edited (lineup.editSubAction, subSheet.* +10, subs.removedMany,
      // overview.gameRemoved; subSheet.replaces and subs.remove gone).
      // +2: subSheet.dropped as _one/_other, +subSheet.comesOnLater. 5618.
      // +timerOverlay.plannedSubAndMoveMadeToast. 5605 + 13 + 1 = 5619.
      // One-row planner footer: -planCreateGames.footerAllCreated_one/_other, +footerUpdateFailed. 5618.
      // Auto-fill in the planner's bottom row: +lineup.openPositions, fillPositions,
      // fillPositionsLabel (_one/_other each). 5624.
      // Update notices: +updateBanner.testVersionMessage, updatedTitle, okButton. 5627.
      // Merged with master (iPhone guide and overlays: +13 iosInstall.*, +4 installPrompt.*, +2 settingsModal.iosInstall*). 5646.
      // Treenit intro: +1 (alsoGames). 5647.
      // Planner's side-by-side view removed: -lineup.viewSingle, viewGrid, -overview.editLineup. 5644.
      // Opponent goal logged at once (owner 2026-12-31): -timerOverlay.confirmOpponentGoal / confirmOpponentGoalTitle. 5642.
      // Empty and failed views (visual step 6): +23 card titles, lines and buttons, -3 lines the cards replace. 5662.
      // The unfinished new-match form: +newGameSetupModal.unfinishedMatch, startOver. 5664.
      // Goals edited in the finish screen's Goals card: the goal log's keys out, goalsCard.* in; recap.subtitle -> recap.cue, +recap.alsoInSquad.
      // Shared texts in words: +evidence.textTitle, evidence.allTime, planDayReport.onBench. 5644.
      // Even playing times: firstPlan +16 (new lineup, second keeper, how the changes are made), planner +9 (half-time-only confirm,
      // rows and sheet titles by name, outfield gap and keeper apart) -3 (one-keeper advice, second wording of the gap). 5666.
      // Next-match batch: +nextGameStep.timeLabel, sideLabel, timerOverlay.resetClock, training.suggest.unfinished. 5670.
      // Planned playing time over the season: +27 plannedMinutes.*. 5697.
      // The formation row of the plan: +2 firstPlan.*. 5699.
      // Kept practices: +training.session.discardNewTitle, discardNewBody. 5701.
      // Adding a player from a team, with the same-player question: +5 samePlayer.*, +teamRosterModal.notInTeam. 5707.
      // The plan view's facts line removed: -firstPlan.facts, +firstPlan.seasonMinutes. 5701.
      // Players and single changes in the one-match plan: +19 firstPlan.*, +2 subs.*, -2 (the way to the full planner, the rotation sheet). 5726.
      // Robot coaches, round 2: +7 -5 firstPlan.*, +1 plannedMinutes.neverThere, +3 attendance.evenOut*. 5732.
      // All shirt numbers on one list: +taso.numbersTitle, sameNumber, numbersPartlySaved. 5735.
      // A new practice from a theme has its own button: +training.suggest.create. 5738.
      // Undo in more places: +4 deletedGame.*, +lineup.filled, -loadGameModal.deleteWarning. 5742.
      // Player statistics open with the list: +playerStats.allPlayers, byGame, -5 (player picker, metric menu, log title). 5739.
      // Texts that nothing in the app used any more: -718. 5021.
      // Treenit shortcuts under the next practice: +2 training.shortcut.*, -4 (the old rows' subtitles). 5019.
      expect(enKeys.length).toBe(5019);
    });

    it('FI key count should match expected (update snapshot if intentional)', () => {
      // Update this number when intentionally adding/removing keys
      // Previous: 2055 → ... → 2282 → 2323 → 2372 → 2418 → 2419 → 2420 → 2421 → 2442
      // Settings feedback: friendly email path plus copyable app info
      // Goal log source of truth (+6, see EN above)
      // +2: deleteAccountKeepDataHint, deleteAccountExportButton (delete-account export affordance)
      // +13: settingsModal.restorePoints.* (Data Safety Layer 1 restore-point UI)
      // +3: backupReminder.* (Data Safety Layer 2 off-device backup reminder banner)
      // +1: fullBackup.exportDownloaded (clear "saved to Downloads" message on download fallback)
      // +1: assessmentMetrics set A (6 new ids added, 5 legacy removed = net +1)
      // +5: assessmentScale.level1..5 (5-level developmental word scale)
      // +6: settingsModal assessment rating-style toggle (label, hint, 3 options, save error)
      // +8: development view - recency toggle (2), focus/strengths (2), assessmentTrend.* (4)
      // +2: development radar legend (radarNow, radarBaseline)
      // +2: planner UI rounds - playtimePlanner.lineup.autoFill, playtimePlanner.balance.gameShort
      //     (part of the count baseline above; listed for completeness - PR #650 review nit)
      // +10: gameSettingsModal.reapplyPlan.* (Planner Phase 3.3 re-apply-plan button/confirm/toasts)
      // +5: playtimePlanner.overview.* bulk re-apply (Planner Phase 3.4 update-linked-games)
      // +1: playtimePlanner.overview.reapplyDonePartial (bulk partial-failure toast, PR #650 review)
      // +13: Batch C - _one/_other plural pairs for 7 planner/reapply count strings (+7),
      //      ConfirmationModal titles/labels/warning for plan delete + bulk re-apply (+4),
      //      playtimePlanner.gkShort (+1), playtimePlanner.subs.rowInOut (+1)
      // +1: playtimePlanner.lineup.gameTabs (game tab strip aria-label - 1-tap game switching)
      // +10: plan roster editing (overview.editPlayers + playtimePlanner.players.* - Phase 4)
      // +1: playtimePlanner.lineup.fairnessStrip (worst-first totals strip in the lineup view)
      // +1 net: sub bottom sheet (+5: lineup.subAction, lineup.notInGame, subs.addHint,
      //         subSheet.title, subSheet.halftime; -4: the old dropdown form's
      //         subs.slotLabel/choose/add/noSlots)
      // +7 net: minutes-view redesign (+8: balance zeroMinutes pair, spreadLabel/Detail,
      //         gkLabel/Detail, focusDelta, focusOnShare; -1: notPlaying, absorbed by
      //         the zero-minutes warning)
      // +6: playtimePlanner.overview.suggest* (fair-lineup generator button/confirm/toast)
      // +1: playtimePlanner.overview.gridButton (all-games-side-by-side view)
      // +3 net: plan-manager flow (+4: manager.title/new/meta, lineup.gameName;
      //         -1: versions.switchLabel, dropdown replaced by the manager)
      // -1: playtimePlanner.setup.teamHint (explanatory text under team select removed)
      // +1 net: overview composition rework (+3: overview.notCounted,
      //         lineup.includedToggle/excludedToggle - include dot on game tabs;
      //         -2: overview.included checkbox, overview.rosterSummary - replaced
      //         by roster checkboxes and tab dots)
      // +5: manager 3-dot menu + archive (manager.actions/archive/unarchive/
      //     archivedBadge/showArchived)
      // +4: overview format editor (overview.addGame/removeGame/
      //     trimConfirmTitle/trimConfirmMessage - post-creation plan editing)
      // +1 then -1: lineup.renameGame (pencil rename, superseded same day by
      //     the tap-editable game name in the header)
      // +2 net: tabs restructure (+7: tabs.games/minutes/plan,
      //     lineup.viewToggle/viewSingle/viewGrid, players.replaceTitle;
      //     -5: balance.view, overview.gridButton/editPlayers,
      //     players.title/addHeading - hub buttons replaced by peer tabs)
      // -3 net: field polish (+1 subSheet.existing - in-sheet sub removal;
      //     -4: lineup.hint/pickForSlot/viewToggle, subs.addHint -
      //     instruction copy removed, toggle became one icon button)
      // +2: lineup.noPlayers (zero-player empty state) + loadError (initial
      //     load-failure toast) - review batch B
      // +1: lineup.absentHeading (per-game availability chips)
      // -1 net: review round (+1 lineup.benchEmptyAbsent; -2 dead keys
      //     lineup.benchHeading, overview.newPlan)
      // +2: balance.sitsOut_one/_other (zero-minutes warning split: red = no
      //     minutes ANYWHERE, amber = sits out a full game but plays elsewhere)
      // -3/+2 net -1: menu groups regrouped by scope (see the en note above)
      // +1: controlBar.teamStats (PR 0.2: stats menu entry split match vs team)
      // +5: startScreen home tab bar (see the en note above)
      // +2: startScreen front page (see the en note above)
      // -3: orphaned start-screen button keys pruned (see the en note above)
      // +3: Team tab panel rows (see the en note above)
      // +5: gear bucket keys (see the en note above)
      // -5: orphaned footer keys pruned (see the en note above)
      // +1: startScreen.tasoLink (see the en note above)
      // +5: the pitch is its own field (see the en note above)
      // +9: planner rotations & swaps (subs.inGameGroup, lineup.swapAction,
      //     swapSheet.title/hint/who/withLabel/noTargets, swap.done,
      //     conflicts.row) - any-player subs + whole-game player swap
      // -2 net: direct-manipulation swap replaced the swap sheet (-6:
      //     swapSheet.* + lineup.swapAction; +4: lineup.subStint/
      //     removeSubAction/clearAll/clearedAll)
      // +4: a11y announcements for direct-manipulation edits
      //     (lineup.clearedSlot/movedSub/subPlayerChanged/promotedStarter)
      // +1: lineup.benchLabel (sideline strip heading on the planner field)
      // +6: plan-wide field reset (lineup.clearAllGames + confirm
      //     title/message/warning/label + clearedAllGames announcement)
      // +1: controlBar.home (3.1: the one way back to club scope - menu
      //     "Koti" entry + the top-bar house icon share the label)
      // -17/+1 net -16: 3.1 menu shrink review - dead controlBar keys of the
      //     removed menu entries and the deleted save-before-new chain
      //     (discard, saveAndContinue, saveBeforeNew*, startNewMatch*,
      //     startScreen, loadGame, newGameButton, manage*, rulesDirectory,
      //     backupRestore, signOut); +1 controlBar.backToHome (the top-bar
      //     house icon's own accessible name - distinguishes it from the
      //     menu's "Koti" entry for screen readers)
      // -2: controlBar.menu.teamAndApp/.settings - the section headings of
      //     the menu groups the 3.1 shrink deleted (review round 2 catch)
      // +3: startScreen.rowCompetitions/rowPlayerStats/gearSignOut (3.1b Home
      //     polish: Kaudet & Tilastot become REAL panels with entry rows;
      //     direct sign out in the gear sheet)
      // +2: gameSettingsModal.addToClubRoster(+Placeholder) - the 3.2 roster
      //     bridge: inline club-roster add in the game's player picker
      // +1: gameSettingsModal.addToClubRosterFailed (3.2 review: a failed
      //     club-write must say why nothing happened)
      // -2/+2 net 0: firstGameGuide.startNewGameTip/loadGameTip retired (the
      //     3.1 menu shrink moved those actions Home; final-PR review catch)
      //     -> assessPlayersTip/backHomeTip describe the menu that exists
      // +1: gameSettingsModal.addToClubRosterNickname (walkthrough W1: the
      //     disc shows the nickname - the inline add must capture it)
      // -1: startScreen.rowPlayerStats - W8 replaced the two stats rows with
      //     one row per aggregate tab, reusing gameStatsModal.tabs.* labels
      // +4: startScreen.statsSeason/-Tournament/-Overall/-Player (walkthrough
      //     round 2 R4: the stats rows get their own compound names -
      //     Kausitilastot/Turnaustilastot/Kokonaistilastot/Pelaajatilastot)
      // +1: controlBar.rulesDirectory restored - R6 put Rules back in the
      //     match menu after the 3.1 cleanup had removed the then-dead key
      //     (fi 'Säännöt' was falling back to English)
      // -1: controlBar.stats - the menu's "Match stats" entry was identical
      //     to Game report (same modal, same landing) and was collapsed
      //     (deep-review); aggregate stats live behind "Team stats ->"
      // +8: deep-review i18n batch - keys used in code but missing from BOTH
      //     locales (Finnish users saw English fallbacks): controlBar.
      //     noPlayersForNewGame/openTimer/toggleTacticsBoardShow,
      //     gameStatsModal.noGoals/deleteEventFailed, common.futsal,
      //     gameSettingsModal.errors.seasonUpdateFailed/tournamentUpdateFailed
      // -2: gameStatsModal.tabs.friendlies/.titleFriendlies - the dedicated
      //     friendlies stats tab was removed (overflowed the tab row); friendly
      //     stats stay behind the "include friendlies" toggle
      // Merged master: the planner Balance PRs (#682/#683) added their own keys.
      // -1: seasonTournamentModal.title - orphaned when Kaudet/Turnaukset split
      //     off its own kind-scoped managerTitle; net branch count lands at 2855.
      // -1: auth.errors.passwordTooWeak removed - the 3-of-4 password composition
      //     rule was deleted (funnel Phase 1), so the message is no longer thrown.
      // Stats filter panel: the redesigned bar added filters/filtersApply/
      //     filtersClear and dropped the keys only the old control used
      //     (filtersButton, filtersTitle, clearFilters); +1 common.all, which
      //     the Sport/Gender "All" options had been reading from a fallback with
      //     no key behind it (Finnish saw English); -1 common.genderAll, which
      //     only the old control used. Net 0 over master. Lands at 2855.
      // +1: gameStatsModal.friendliesIncluded - the closed filter bar's word for
      //     the friendlies toggle, which moved from the header into the panel.
      // +1: startScreen.dashTeamLabel - the Home team row's caption, now a
      //     dropdown instead of pills. Lands at 2857.
      // Merged master (stats filter bar, friendlies in the panel, Home team row)
      //     into the Kirjuri branch; the count below is the union.
      // +22 voiceNotesInfo.* (the page a coach sends to families), +3 aiSettings
      //     experimental tag, note and family-page link. Lands at 3118.
      // +2: settingsModal.assessmentsEnabledLabel/Hint - the switch that keeps
      //     player assessments off by default (owner, 2026-09-09). Lands at 3120.
      // +13 taso.* - the Taso helper: squad and match report in Taso's order.
      //     Lands at 3133.
      // +3: gameStatsModal.wrapUpGoals/wrapUpScorers/wrapUpNotes - the three
      //     consistency checks in the finish-game checklist. Lands at 3136.
      // +1: gameStatsModal.spineNotesEmpty - a numbered step must never render
      //     empty. Lands at 3137.
      // +15 evidence.* - the player summary (Pelaajakooste). Lands at 3152.
      // +5 noteComposer.* - writing a note about a player by hand, which had
      //     no path at all before. Lands at 3157.
      // +3 noteComposer record keys: the composer can dictate too. Lands at 3160.
      // +1: noteComposer.transcribing - writing out the recording on the spot.
      // +1: gameStatsModal.wrapUpVoiceNotesDone - the recordings row, once the
      //     clips are written out. Lands at 3162.
      // +6 net in evidence.*: the player summary lost teamGames/externalGames/
      //     external/subtitle and gained competitions, the three counted words
      //     in both plural forms, and three section labels. Lands at 3168.
      // +8 game captains (see EN above). Lands at 3178.
      // +1 net in rulesDirectory.* (see EN above). Lands at 3179.
      // +2 formations.4v4.* (see EN above). Lands at 3181.
      // +8 rulesDirectory.* game-formats table (see EN above). Lands at 3189.
      // (+1 more on review: formatsFutsalOnly - see EN above.) Lands at 3190.
      // +5 rulesDirectory.* the three-places map (see EN above). Lands at 3195.
      // +8 rulesDirectory.* law lookup (see EN above). Lands at 3203.
      // +2 rulesDirectory.* page-jump honesty (see EN above). Lands at 3205.
      // +6 net for the in-app rule viewer (see EN above). Lands at 3211.
      // +1 ruleViewer.canvasLabel (see EN above). Lands at 3212.
      // +3 net for the contextual formats section (see EN above). Lands at 3215.
      // +5 Home visual pass (see EN above). Lands at 3220.
      // +6 pluralised counts (see EN above). Lands at 3226.
      // +4 pluralised Kilpailut counts (see EN above). Lands at 3230.
      // +2 plan <-> game round trip (see EN above). Lands at 3232.
      // +9 opponentList.* (see EN above). Lands at 3241.
      // +2 inline add on the game form (see EN above). Lands at 3243.
      // +9 opponentSweep.* (see EN above). Lands at 3252.
      // +1 appliedListsOnly (see EN above). Lands at 3253.
      // +1 fieldTools.togglePlannedSubs (see EN above). Lands at 3254.
      // +3 fieldTools.planView* (see EN above). Lands at 3257.
      // -3 startScreen.group* (see EN above). Lands at 3254.
      // +2 kit colour label + clear (see EN above). Lands at 3256.
      // +10 kitColor.* swatch names (see EN above). Lands at 3266.
      // +1 kitColorCustom (see EN above). Lands at 3267.
      // -1 startScreen.dashRecent (see EN above). Lands at 3266.
      // +1 grouped planned subs (see EN above). Lands at 3376.
      // +3 sign-out unsynced-changes warning (see EN above). Lands at 3390.
      // +3 cloud-mode restore messages (see EN above). Lands at 3393.
      // +1 restoreInterruptedRepeat (see EN above). Lands at 3394.
      // +1 cloudPushQueued _one/_other (see EN above). Lands at 3395.
      // +4 End period/End match (see EN above). Lands at 3399.
      // +1 export.record (see EN above). Lands at 3400.
      // +1 export.countedInTotals. Lands at 3401.
      // +1 export.noGamesForPlayer. Lands at 3402.
      // +2 opponentSweep.usedIn_one/_other. Lands at 3404.
      // +3 opponentSweep.mergeWarning_one/_other, mergeConfirm (review 7.14). 3407.
      // +1 tournamentDetailsModal.levelInUse (review 7.15). 3408.
      // +5 list empty/no-results texts (review 7.L4). 3413.
      // +5 / -3 (review 7.L7). 3415.
      // +4 (review 7.L11). 3419.
      // +48 (review 8.2). 3467.
      // +7 (review 8.3). 3474.
      // +24 (review 8.7). 3498.
      // +9 / -1 (review 8.8). 3506.
      // +16 (review 11.1). 3522.
      // -2 (selection notice removed). 3531.
      // +6 (Seura club card). 3615.
      // +7 (Home tab heroes). 3622.
      // +32 privacy 2026-11: policy (+9 -1 IP), terms art. 28 / player data (+16), Settings privacy + field hints (+8). 3657.
      // +1 playerStats.goalsAssistsShort (match log G+A figure). 3657.
      // +8 / -2 league & tournament cards (record line, starts-in chip). 3663.
      // +6 / -4 Home "Joukkueet" card; top scorers removed. 3665.
      // +22 Playbook library. 3700.
      // +1 Playbook focus mode. 3701.
      // +21 Playbook game themes (see EN). 3722.
      // +18 club code sheet (see EN). 3740.
      // +1 match menu "Ottelun teemat". 3741.
      // -3 Home next-match themes row removed (see EN). 3738.
      // +7 / -6 privacy pass (labs, typed-only report copy, support email; paid terms removed). 3739.
      // Master side (for reference; counted from its own base):
      // +7 / -6 privacy pass (labs, typed-only report copy, support email; paid terms removed). 3666.
      // +8: layoutNotice.* (the basic-layout notice dialog)
      // +7 demo prep (2026-11-25): taso.shootout; planner formatSummary and
      //     reapplyDoneNoRoster split into _one/_other; manager.games/players _one/_other. 3681.
      // -2 fieldTools.planViewGhosts/togglePlannedSubs (see EN above). 3679.
      // +8: layoutNotice.* (the basic-layout notice dialog). 3674.
      // +38 planCreateGames.* (2026-11-25). 3712.
      // +9 / -5 batch sheet game blocks; venue + HH/MM placeholders removed. 3716.
      // +36 planDayReport.* (tournament day report, 2026-11-25). 3757.
      // master: competitionReport -6/+3 (migration 068) and +10 planDayReport.* +20 competitionReport.*. 3784.
      // Merge of feat/pelitapa with master (3784): +73 pelitapa keys. 3857.
      // +2 privacyPolicy.dataWeCollect.featureAccess* (feature / content access records). 3859.
      // Timer sub clarity: timerOverlay.confirmSubButton -> resetSubTimerButton, +plannedSwapOne/Two/Many, showSubTimer, makePlanForGame. 3864.
      // Compact chain cards: +2 playtimePlanner.lineup.chainShowAll_one/_other, +3 playtimePlanner.chainSheet.*. 3869.
      // Demo findings batch: +taso.missingNumbers_one/_other/Fix, +timerOverlay.plannedSubDone, +rulesDirectory.juniorSeriesNote, -playerStats.perGameShort. 3873.
      // Plan report named by the plan: +planDayReport.finishOpen. 3874.
      // Setup flow fixes: +6 startScreen optional steps, +6 playtimePlanner.setup competition/name, -setup.defaultName, +planCreateGames.createAllCount, +4 unifiedTeamModal create-competition. 3898 (after master's 3882).
      // iOS readiness: +playbook.exitFocusMode (focus-mode exit button). 3899.
      // Cloud required for new users: +4 cloudInvite.*, +auth.introWhyAccount. 3904.
      // Planner audit fixes: +playtimePlanner.overview.subTimesAdjusted, +lineup.promoteBlocked/comingOnLabel/comingOnAt/comingOnTitle, +subSheet.replaces. 3910.
      // Self-applying updates (-3, see EN above). 3907.
      // Training planner foundation (+3, see EN above). 3910.
      // Club layer part 2 (+26, see EN above). 3936.
      // Training drill library (+90, see EN above). 4000.
      // Drill player count + focus tags (+24, see EN above). 4024.
      // Training session builder (+78, see EN above). 4190.
      // Club layer part 4 (+68, see EN above). 4258.
      // Club event log (+28). 4286.
      // Training part 5 (+30, see EN above). 4342. + training.week.upNext. 4343.
      // Club layer part 5 (+74, see EN above). 4417. Pre-move copy (+5). 4422.
      // Treenit iteration 1 PR 1 (+4, see EN above). 4426. Theme chips "Show all" (+2). 4428.
      // Treenit iteration 1 PR 2 (+64 -11, see EN above). 4481.
      // Treenit iteration 1 PR 3 (+93 -3, see EN above). 4571.
      // Treenit iteration 1 PR 4 (+61, see EN above). 4632.
      // Treenit iteration 2 (+7 -1, see EN above). 4638.
      // Treenit design review (+18). 4658. Treenit iteration 4 (+48 -6, see EN above). 4700.
      // Treenit iteration 5 (+8 -7, see EN above). 4701.
      // + training.suggest.inPractice. 4702.
      // #30 competition venue (+4 -4, see EN above). 4702.
      // Treenit #31 ages and Helpota / Vaikeuta (+15, see EN above). 4719.
      // Competition summary #34 (+21, see EN above). 4740.
      // Treenit #33 phases (+13, see EN above). 4753.
      // Treenit route arrows + pen (+7, see EN above). 4760.
      // Treenit #35 Luonnostele (AI) (+29, see EN above). 4789.
      // Treenit release (see EN above). 4833. Treenit item size (+11, see EN above). 4844.
      // Dictation echo guard (+2, see EN above). 4846.
      // Share per drill: +3 training.share.overview / phase / fromStartRange. 4849.
      // Treenit #35 "Kuva" (+20, see EN above). 4829.
      // Treenit #35 "Harjoitus kuvasta" (+15, see EN above). 4844.
      // preview/treenit-all: both above together. 4884.
      // Ottelulehti share style (+4, see EN above). 4888.
      // Words (-1 +1, see EN above). 4888.
      // Treenit structure (+16 -2, see EN above). preview/treenit-all with the AI funnel: 4926.
      // + full-screen editor (E, +13 -4). 4935.
      // Planning + sharing (+44, see EN above).
      // preview/treenit-all with P: 4979.
      // Round 2 (owner 2026-12-10): +7 ai.sendingTitle, ai.elapsed, aiPlan.sendingTitle, aiFunnel.progressTitle,
      // equipment.less, equipment.more, session.dragHintOnce; -5 ai.sending, aiPlan.sending, equipment.manual,
      // equipment.reset, diagram.sizeShort. 4981.
      // Round 3 design (Välineet C, editor B + C's selection sheet): +25 (equipment summary/source
      // lines, quick add; the dock groups, the tray, the templates strip, the selection sheet)
      // -14 (the palette, the last-used tool, the old popover and strip words). 4992.
      // Round 4 design A (magnet sheet, start card, zoom; Välineet magnets): +16 (diagram hintSelected, hintZoom,
      // more, moreTitle, moreAside, moreGroup.players/equipment/draw, sheetCollapse, sheetExpand, startTitle,
      // startHint, startBlank, team, zoneRectLong, zoomFit) -12 (diagram group.players/moves/equipment/draw,
      // areaChip, hintMove, layoutShort, trayHintArrow, trayHintPlace, trayMore, trayLess; equipment.ownShort). 4996.
      // r5 HUB (Tapahtumat hero, Tulossa, Näin aloitat steps): +19 (training.hub.* x12, intro eyebrow/step1-3/
      // step1Body-step3Body) -5 (intro body/ok/where, calendar list/modeLabel). 5010.
      // preview/treenit-all: the r5 HUB and the r5 session editor together. 5026.
      // r5 RUN (run mode, end-of-practice summary, held practice): +41 (training.run.* x11, training.summary.* x17,
      // training.past.* x7, card allPresent/attendanceHintUnmarked/notMarked/notMarkedShort/notMarkedTitle, lastNote). 5037.
      // preview/treenit-all: the r5 HUB, the r5 session editor and the r5 run mode together. 5067.
      // r5 session editor: +22 -6 (see EN above). 5012.
      // r5 library (Harjoitteet): +41 (detail.*, library.*, drills.pointsHeadingShort and the player stepper labels, library.searchShort). 5052.
      // preview/treenit-all: HUB + session editor + run mode + library together. 5109.
      // Treenit polish: +29 -9 (see EN above). 5129.
      // Treenit back fix: +3 (see EN above). 5132.
      // Magnet row (owner r5): -7 (diagram more, moreTitle, moreAside, moreGroup.players/equipment/draw, zoneRectLong). 5125.
      // Merged with master (#1213 departure drive time: +2). 5136.
      // Editor layout r6d: +9 (see EN above). 5145.
      // Player names in statistics (master, +4, see EN above). 5149.
      // r9 editor menu + phase popover + guide + Kiinnitys (see EN above). 5194; r11 -startHint: 5193; r13 (see EN above): 5206; r14 (see EN above): 5233; r15 (see EN above): 5235; r17 (see EN above): 5238; r18 (see EN above): 5246; r19 (see EN above): 5260; r20 (see EN above): 5264; r24 (see EN above): 5265; merged with master (Samsung notice +4): 5269; r25 (see EN above): 5278; r27 (see EN above): 5277; legal batch 2026-12-17 (see EN above): 5288; r28 + O8 (see EN above): 5304; r29 (see EN above): 5308; merged with master (update prompt back +2): 5310; r30 (see EN above): 5312; r31 (see EN above): 5317.
      // Rastit + Aktiivinen aika (see EN above). 5420. r33 (see EN above): 5429.
      // r35 batch (see EN above): 5448; the verifier's toast: 5449; Muokkaa mittausta (+51): 5500; +3: 5503.
      // T28/T29 "D": +18 / -7 (see EN). 5514.
      // Merged with master (Sentry triage storage messages +8, see EN above). 5522.
      // r36 T32 (see EN above): 5543.
      // r36 owner review (see EN above): 5546.
      // r37 T39 (see EN above): 5520. r38 A8: 5519. r38 A16/A17: 5521. r38 B1: 5524. r38 A25: 5526. r38 A27: 5527.
      // D4 match video (+2, see EN above): 5529. Final review S23 (+1, see EN above): 5530.
      // Critical fix batch 2026-12: +54 net, see EN above. 5584.
      // Plan into matches (plan-visible item 1): +18 net, see EN above. 5602.
      // Plan on the field (plan-visible): +1 -1, see EN above. 5602.
      // Round 4: +4 -1, see EN above. 5605.
      // +11: planned change can be edited (lineup.editSubAction, subSheet.* +10, subs.removedMany,
      // overview.gameRemoved; subSheet.replaces and subs.remove gone).
      // +2: subSheet.dropped as _one/_other, +subSheet.comesOnLater. 5618.
      // +timerOverlay.plannedSubAndMoveMadeToast. 5605 + 13 + 1 = 5619.
      // One-row planner footer: -planCreateGames.footerAllCreated_one/_other, +footerUpdateFailed. 5618.
      // Auto-fill in the planner's bottom row: +lineup.openPositions, fillPositions,
      // fillPositionsLabel (_one/_other each). 5624.
      // Update notices: +updateBanner.testVersionMessage, updatedTitle, okButton. 5627.
      // Merged with master (iPhone guide and overlays +19, see EN above). 5646.
      // Treenit intro: +1 (alsoGames). 5647.
      // Planner's side-by-side view removed: -lineup.viewSingle, viewGrid, -overview.editLineup. 5644.
      // Empty and failed views (visual step 6): +23 card titles, lines and buttons, -3 lines the cards replace. 5662.
      // The unfinished new-match form: +2 (see EN above). 5664.
      // Goals card in place of the goal log, recap.cue + alsoInSquad (see EN).
      // Shared texts in words: +3, see EN above. 5644.
      // Even playing times: firstPlan +16 (new lineup, second keeper, how the changes are made), planner +9 (half-time-only confirm,
      // rows and sheet titles by name, outfield gap and keeper apart) -3 (one-keeper advice, second wording of the gap). 5666.
      // Next-match batch: +4 (see EN above). 5670.
      // Kept practices: +2 (see EN above). 5701.
      // Same-player question and team line: +6 (see EN above). 5707.
      // The plan view's facts line removed: -firstPlan.facts, +firstPlan.seasonMinutes. 5701.
      // Players and single changes in the one-match plan: +19 firstPlan.*, +2 subs.*, -2 (the way to the full planner, the rotation sheet). 5726.
      // Robot coaches, round 2: +7 -5 firstPlan.*, +1 plannedMinutes.neverThere, +3 attendance.evenOut*. 5732.
      // All shirt numbers on one list: +taso.numbersTitle, sameNumber, numbersPartlySaved. 5735.
      // A new practice from a theme has its own button: +training.suggest.create. 5738.
      // Undo in more places: +4 deletedGame.*, +lineup.filled, -loadGameModal.deleteWarning. 5742.
      // Player statistics open with the list: +playerStats.allPlayers, byGame, -5 (player picker, metric menu, log title). 5739.
      // Texts that nothing in the app used any more: -718. 5021.
      // Treenit shortcuts under the next practice: +2 training.shortcut.*, -4 (the old rows' subtitles). 5019.
      expect(fiKeys.length).toBe(5019);
    });
  });
});

describe('i18n-types.ts Validation', () => {
  const typesPath = path.join(process.cwd(), 'src/i18n-types.ts');

  it('i18n-types.ts should exist', () => {
    expect(fs.existsSync(typesPath)).toBe(true);
  });

  it('i18n-types.ts should have correct number of keys', () => {
    const typesContent = fs.readFileSync(typesPath, 'utf8');
    // Count the number of translation key entries
    const keyMatches = typesContent.match(/\| '[^']+'/g);
    const keyCount = keyMatches ? keyMatches.length : 0;

    const enContent = fs.readFileSync(enPath, 'utf8');
    const en = JSON.parse(enContent);
    const enKeys = getAllKeys(en);

    expect(keyCount).toBe(enKeys.length);
  });
});

/**
 * Review 8.2: ~45 keys were used in code but missing from both locales, so a Finnish
 * coach saw the English fallback (error toasts, labels, screen-reader names). Every
 * static key passed to t() in src/ must exist in both locale files (a plural key
 * counts as present through its _one/_other forms).
 * @critical
 */
describe('Keys used in code', () => {
  const srcRoot = path.join(process.cwd(), 'src');
  const sourceFiles: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== '__tests__') walk(full);
      } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.|i18n-types/.test(entry.name)) {
        sourceFiles.push(full);
      }
    }
  };
  walk(srcRoot);

  const flatKeys = (locale: string) =>
    new Set(getAllKeys(JSON.parse(fs.readFileSync(path.join(process.cwd(), 'public/locales', locale, 'common.json'), 'utf8'))));
  const present = (keys: Set<string>, key: string) =>
    keys.has(key) || keys.has(`${key}_one`) || keys.has(`${key}_other`);

  // t('a.b' ...) / i18n.t('a.b' ...) with a literal, dotted key (template keys skipped).
  const keyPattern = /(?<![\w.])(?:t|i18n\.t)\(\s*(['"])([A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)+)\1/g;

  it.each(['en', 'fi'])('every static t() key exists in %s', (locale) => {
    const keys = flatKeys(locale);
    const missing = new Set<string>();
    for (const file of sourceFiles) {
      const source = fs.readFileSync(file, 'utf8');
      for (const match of source.matchAll(keyPattern)) {
        if (!present(keys, match[2])) missing.add(`${match[2]} (${path.relative(srcRoot, file)})`);
      }
    }
    expect([...missing].sort()).toEqual([]);
  });
});

/**
 * House rule (owner): Finnish UI copy says "Paina" / "vedä", never "napauta" or "raahaa".
 * @edge-case
 */
describe('FI copy wording', () => {
  it('has no "napauta" or "raahata" forms', () => {
    const fiAll = JSON.parse(fs.readFileSync(path.join(__dirname, '../../public/locales/fi/common.json'), 'utf8')) as Record<string, unknown>;
    const offending = getAllKeys(fiAll).filter((k) => {
      const v = getValueAtPath(fiAll, k);
      return typeof v === 'string' && /napaut|raaha/i.test(v);
    });
    expect(offending).toEqual([]);
  });
});
