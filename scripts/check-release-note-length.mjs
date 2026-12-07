/**
 * Release Notes Guard, length half: a coach-visible note line must fit the
 * "Updated" banner, which cuts anything longer than MAX_NOTE_CHARS
 * (src/utils/updateNotes.ts) with "…" - a cut note reads as broken.
 *
 *   node scripts/check-release-note-length.mjs [newCount]
 *
 * Checks the newest `newCount` entries of release-notes.json (default 1: the
 * entry the PR adds). Older entries are history and are never rewritten, so
 * they are not checked. Internal entries never reach the banner and are
 * skipped. Exit 1 lists every line that is too long.
 */
import { readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The banner's limit, read from the one place the app defines it. */
export function readMaxNoteChars(source = readFileSync(path.join(ROOT, 'src/utils/updateNotes.ts'), 'utf8')) {
  const match = source.match(/export const MAX_NOTE_CHARS\s*=\s*(\d+)\s*;/);
  if (!match) throw new Error('MAX_NOTE_CHARS not found in src/utils/updateNotes.ts');
  return Number(match[1]);
}

/** Every visible note line in `releases` longer than `max`, as readable strings. */
export function overlongNoteLines(releases, max) {
  const problems = [];
  for (const release of releases) {
    if (!release || release.internal) continue;
    for (const lang of ['fi', 'en']) {
      for (const line of release[lang] ?? []) {
        const length = String(line).trim().length;
        if (length > max) problems.push(`${release.date ?? '?'} ${lang} (${length} > ${max}): ${line}`);
      }
    }
  }
  return problems;
}

if (process.argv[1] && process.argv[1].endsWith('check-release-note-length.mjs')) {
  const newCount = Math.max(1, Number.parseInt(process.argv[2] ?? '1', 10) || 1);
  const { releases } = JSON.parse(readFileSync(path.join(ROOT, 'release-notes.json'), 'utf8'));
  const max = readMaxNoteChars();
  const problems = overlongNoteLines(releases.slice(0, newCount), max);
  if (problems.length > 0) {
    for (const p of problems) console.error(`::error::Release note line too long for the update banner - ${p}`);
    process.exit(1);
  }
  console.log(`✓ New release note lines fit the update banner (max ${max} characters).`);
}
