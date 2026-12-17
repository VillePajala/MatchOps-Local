/**
 * The notes the "Päivitys saatavilla" prompt shows before the app updates.
 *
 * A coach who was away for several deploys gets ONE prompt listing what changed
 * since the release they are running, not only the newest release. The list stays short
 * enough for a phone held at the pitch (owner, 2026-12-02):
 * - at most MAX_UPDATE_NOTES lines, each at most MAX_NOTE_CHARS characters
 *   (cut at a word boundary, ending in "…");
 * - identical lines appear once ("Pieniä korjauksia ja parannuksia." from three
 *   releases is one line);
 * - the plain "small fixes" lines go last, so the specific changes are what fits;
 * - more distinct lines than fit: the newest two plus "…ja muita parannuksia".
 * Internal releases (`internal: true` in release-notes.json) contribute nothing;
 * when every newer release is internal there is no prompt at all.
 */

export interface ChangelogRelease {
  /** Position in release-notes.json counted from the oldest entry (= NEXT_PUBLIC_RELEASE_SEQ). */
  seq: number;
  internal?: boolean;
  notes: { en?: string[]; fi?: string[] };
}

export type NotesLanguage = 'en' | 'fi';

export const MAX_UPDATE_NOTES = 3;
// The card wraps lines, so a whole note fits; this only stops a runaway one.
// The Release Notes Guard (scripts/check-release-note-length.mjs) fails a PR
// whose new note is longer, so a real note is never cut.
export const MAX_NOTE_CHARS = 160;

const MORE_LINE: Record<NotesLanguage, string> = {
  fi: '…ja muita parannuksia',
  en: '…and other improvements',
};

// The plain catch-all lines release-notes.json uses for small releases.
const GENERIC_LINES = new Set(
  [
    'Pieniä korjauksia ja parannuksia',
    'Small fixes and improvements',
    'Korjauksia',
    'Bug fixes',
  ].map((line) => normalize(line)),
);

function normalize(line: string): string {
  return line.trim().replace(/[.!\s]+$/, '').toLowerCase();
}

/** Cut a line to at most `max` characters at a word boundary, ending in "…". */
export function truncateNote(line: string, max = MAX_NOTE_CHARS): string {
  const text = line.trim();
  if (text.length <= max) return text;
  let cut = text.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(' ');
  // A single very long word is cut mid-word rather than leaving almost nothing.
  if (lastSpace > max / 2) cut = cut.slice(0, lastSpace);
  return cut.replace(/[\s,;:.\-–—]+$/, '') + '…';
}

export function notesLanguage(language: string | undefined): NotesLanguage {
  return language?.startsWith('en') ? 'en' : 'fi';
}

/** The release this bundle is, stamped by next.config.ts. 0 when unknown. */
export function currentReleaseSeq(): number {
  const seq = Number(process.env.NEXT_PUBLIC_RELEASE_SEQ);
  return Number.isInteger(seq) && seq > 0 ? seq : 0;
}

/**
 * The prompt lines for the releases after `sinceSeq` up to and including
 * `currentSeq`, newest first; `null` when none of them is visible to a coach
 * (all internal), meaning no prompt.
 */
export function buildUpdateNotes(
  releases: ChangelogRelease[],
  sinceSeq: number,
  currentSeq: number,
  language: NotesLanguage,
): string[] | null {
  const visible = releases
    .filter((r) => r.seq > sinceSeq && r.seq <= currentSeq && r.internal !== true)
    .sort((a, b) => b.seq - a.seq);
  if (visible.length === 0) return null;

  const specific: string[] = [];
  const generic: string[] = [];
  const seen = new Set<string>();
  for (const release of visible) {
    const lines = release.notes[language] ?? release.notes.fi ?? [];
    for (const raw of lines) {
      const line = String(raw).trim();
      const key = normalize(line);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      (GENERIC_LINES.has(key) ? generic : specific).push(line);
    }
  }
  const lines = [...specific, ...generic];
  const shown =
    lines.length <= MAX_UPDATE_NOTES
      ? lines
      : [...lines.slice(0, MAX_UPDATE_NOTES - 1), MORE_LINE[language]];
  return shown.map((line) => truncateNote(line));
}
