/**
 * Treenit back guard - the registry (2026-12). Every Treenit surface (a
 * dialog, a full-screen layer, a menu, a confirmation) must answer the phone's
 * back itself, or the back falls through to the layer under it - or, with
 * nothing under it, out of the app (owner report: back on an unsaved drill
 * closed the app).
 *
 * This test reads the Treenit sources and finds every component that renders
 * a surface. Each must register with the back stack in the same component
 * (useModalHardwareBack / useHardwareBackSubLevel / useFullscreenLifetime,
 * or a FullscreenShell, which registers itself), or be listed in OWNED_BY_HOST
 * below with the host that answers back for it. The bottom sheets are all the
 * shared BottomSheet, which registers as its `phoneBack` says: each one must say
 * 'modal' or 'subLevel' itself, or be on the host list too. A new layer without
 * back handling fails CI here. The behaviour itself (back closes only the top
 * layer, never the app) is walked in treenitBackGuard.test.tsx and in the
 * hook's own suite.
 */
import fs from 'fs';
import path from 'path';

const DIR = path.join(__dirname, '..');

/** A component renders a surface: a dialog, a menu, the Treenit modal shell. */
const SURFACE = /role="(?:dialog|alertdialog|menu)"|aria-modal|<TrainingModal\b/;
/** The component answers back itself. */
const REGISTERS = /\buseModalHardwareBack\(|\buseHardwareBackSubLevel\(|\buseFullscreenLifetime\(|<FullscreenShell\b/;
/** The shared bottom sheet (src/components/BottomSheet.tsx), and its own answer to back. */
const SHEET = /<BottomSheet\b/g;
const SHEET_REGISTERS = /\bphoneBack="(?:modal|subLevel)"/g;
const count = (body: string, re: RegExp) => (body.match(re) ?? []).length;
const COMPONENT = /^(?:export\s+)?(?:default\s+)?function\s+([A-Z]\w*)|^(?:export\s+)?const\s+([A-Z]\w*)\s*[:=]/;

/**
 * Surfaces whose back is answered by the component that renders them. Each
 * entry names the host; keep it short and true.
 */
const OWNED_BY_HOST: Record<string, string> = {
  'TrainingModal.tsx:TrainingModal': 'the shell only; every surface built on it registers itself (checked here)',
  'PastSessionView.tsx:PastSessionView': "the Practice Card's read-only face; PracticeCard registers the card's back",
  'PracticeRun.tsx:RunShell': "the Practice Card's frame in run and summary mode; PracticeCard registers the card's back",
};

/** Every Treenit bottom sheet. A new one is found by the scan; it is added here so it cannot drop out unseen. */
const SHEETS = [
  'ActiveClock.tsx:AttachSheet',
  'AddToSessionSheet.tsx:AddToSessionSheet',
  'ChoiceSheet.tsx:ChoiceSheet',
  'DrillDiagramEditor.tsx:Sheet',
  'DrillPreviewSheet.tsx:DrillPreviewSheet',
  'LibraryFilterSheet.tsx:LibraryFilterSheet',
  'PracticeShareSheet.tsx:PracticeShareSheet',
  'SessionEditor.tsx:SaveChoiceDialog',
  'SessionSettingsSheet.tsx:SessionSettingsSheet',
  'TrainingCalendar.tsx:DayListSheet',
  'TreenitIntroSheet.tsx:TreenitIntroSheet',
];

interface Surface {
  key: string;
  registers: boolean;
}

function surfacesIn(file: string): Surface[] {
  const lines = fs.readFileSync(path.join(DIR, file), 'utf8').split('\n');
  const starts: { line: number; name: string }[] = [];
  lines.forEach((l, i) => {
    const m = COMPONENT.exec(l);
    if (m) starts.push({ line: i, name: m[1] ?? m[2] });
  });
  const found = new Map<string, Surface>();
  starts.forEach((start, n) => {
    const end = n + 1 < starts.length ? starts[n + 1].line : lines.length;
    const body = lines.slice(start.line, end).join('\n');
    const ownSurface = SURFACE.test(body);
    const sheets = count(body, SHEET);
    if (!ownSurface && sheets === 0) return;
    const key = `${file}:${start.name}`;
    // A sheet answers for itself only: another registration in the same component (a busy step, a
    // question) does not close it, so it never counts for the sheet.
    const registers = (!ownSurface || REGISTERS.test(body)) && count(body, SHEET_REGISTERS) >= sheets;
    found.set(key, { key, registers });
  });
  return [...found.values()];
}

const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.tsx') && !f.endsWith('.test.tsx'));
const surfaces = files.flatMap(surfacesIn);

describe('Treenit back registry: every layer answers the phone back', () => {
  it('finds the Treenit surfaces (the scan itself works)', () => {
    const keys = surfaces.map((s) => s.key);
    // A few known layers, so a broken scan cannot pass by finding nothing.
    expect(keys).toEqual(
      expect.arrayContaining([
        'DrillEditor.tsx:DrillEditor',
        'DrillDetailView.tsx:DrillDetailView',
        'SessionEditor.tsx:SessionEditor',
        'PracticeCard.tsx:AttendanceSheet',
        'DrillDiagramEditor.tsx:Sheet',
        'DrillDiagramEditor.tsx:BarMenu',
        'DiagramFullscreen.tsx:FullscreenShell',
        'TrainingSettingsSheet.tsx:TrainingSettingsSheet',
        ...SHEETS,
      ]),
    );
    expect(surfaces.length).toBeGreaterThan(20);
  });

  it.each(surfaces.map((s) => [s.key, s] as const))('%s registers its back (or names the host that does)', (_key, s) => {
    if (s.registers) return;
    expect(OWNED_BY_HOST[s.key]).toEqual(expect.any(String));
  });

  it('every bottom sheet is the shared one, and all of them are on the list', () => {
    const src = (f: string) => fs.readFileSync(path.join(DIR, f), 'utf8');
    // A hand-made sheet would bring its own back handling (or none) again.
    expect(files.filter((f) => /\bs1-sheet\b/.test(src(f)))).toEqual([]);
    expect(files.reduce((n, f) => n + count(src(f), SHEET), 0)).toBe(SHEETS.length);
  });

  it('the shared sheet really registers what `phoneBack` says', () => {
    const src = fs.readFileSync(path.join(DIR, '..', 'components', 'BottomSheet.tsx'), 'utf8');
    expect(src).toMatch(/useModalHardwareBack\(phoneBack === 'modal',/);
    expect(src).toMatch(/useHardwareBackSubLevel\(phoneBack === 'subLevel', onClose\)/);
  });

  it('the host list names only surfaces that exist and do not register themselves', () => {
    for (const key of Object.keys(OWNED_BY_HOST)) {
      const s = surfaces.find((x) => x.key === key);
      expect(s).toBeDefined();
      expect(s?.registers).toBe(false);
    }
  });

  it('every Treenit confirmation answers back (hardwareBack, or its host registers for it)', () => {
    const missing: string[] = [];
    for (const file of files) {
      const src = fs.readFileSync(path.join(DIR, file), 'utf8');
      const re = /^([ \t]*)<ConfirmationModal\b/gm;
      let m: RegExpExecArray | null;
      while ((m = re.exec(src))) {
        // The element ends at the "/>" on its own line at the same indentation (props may hold JSX).
        const end = src.indexOf(`\n${m[1]}/>`, m.index);
        const element = src.slice(m.index, end === -1 ? undefined : end);
        if (/\bhardwareBack\b/.test(element)) continue;
        // The host registers for the question itself: useModalHardwareBack(<the isOpen state>, ...).
        const open = /isOpen=\{([^}]+)\}/.exec(element)?.[1].trim();
        if (open && src.includes(`useModalHardwareBack(${open},`)) continue;
        missing.push(`${file}: ${open ?? '?'}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
