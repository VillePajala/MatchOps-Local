/**
 * The lint rule that stops new hand-written looks of the shared controls
 * (eslint/visual-variant-rule.mjs) and its ceilings.
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { Linter } from 'eslint';
import { noNewControlVariantRule } from '../../eslint/visual-variant-rule.mjs';
import { VISUAL_CEILINGS } from '../../eslint/visual-ceilings.mjs';

// jsdom (the project's Jest environment) lacks this; ESLint copies the rule options with it.
globalThis.structuredClone ??= (value) => JSON.parse(JSON.stringify(value));

const ROOT = path.resolve(__dirname, '../..');
const FILE = 'src/components/Example.tsx';

const linter = new Linter({ cwd: ROOT });
const lint = (code, ceilings = {}, filename = FILE) =>
  linter.verify(
    code,
    [
      {
        files: ['**/*.tsx'],
        languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
        plugins: { house: { rules: { variant: noNewControlVariantRule } } },
        rules: { 'house/variant': ['error', { ceilings }] },
      },
    ],
    path.join(ROOT, filename),
  );
const ids = (code, ceilings) => lint(code, ceilings).map((m) => m.messageId);

const IMPORTS = `import { primaryButtonStyle, primaryButtonLargeStyle, segmentTrackStyle, segmentStyle, segmentSelectedStyle, linkStyle, stepperButtonStyle, chipSelectedStyle, chipStyle } from '@/styles/modalStyles';\n`;

/** @critical */
describe('a new hand-written variant fails', () => {
  it.each([
    ['main button', `<button className="s1-primary h-12 rounded-full text-[16px] font-bold">Save</button>`, /main amber button.*primaryButtonStyle/],
    ['main button in a const', `<button className={BTN}>Save</button>; const BTN = 's1-primary flex h-12';`, /main amber button/],
    ['main button in one branch', '<button className={`h-12 ${on ? "s1-primary" : "s1-ghost"}`}>Save</button>', /main amber button/],
    ['amber fill without the house class', `<button className="rounded-full bg-action px-4">Save</button>`, /main amber button/],
    ['amber fill in a const', `<a href="/" className={FILL}>Go</a>; const FILL = 'rounded-full bg-amber-500 px-4';`, /main amber button/],
    ['a size added to the shared button', '<button className={`${primaryButtonStyle} w-full text-sm!`}>Save</button>', /without adding a text size/],
    ['a weight added in a condition', '<button className={`${primaryButtonStyle} ${wide ? "w-full font-bold" : ""}`}>Save</button>', /main amber button/],
    ['segment', '<button className={`flex-1 ${on ? "s1-seg-on text-ink" : "text-ink-3"}`}>Home</button>', /segment.*segmentTrackStyle/],
    ['text link', `<button className="font-semibold text-action underline">More</button>`, /text link.*linkStyle/],
    ['text link on hover', `<a href="/x" className="text-action hover:underline">More</a>`, /text link/],
    ['text link in a const', `<button className={LINK}>More</button>; const LINK = 'min-h-11 text-ink underline';`, /text link/],
    ['minus icon', `<button className="h-11 w-11 rounded-full s1-raised" aria-label="Less"><HiMinus /></button>`, /plus\/minus.*stepperButtonStyle/],
    ['minus icon with another shared style', `<button className={chipStyle}><span><HiOutlineMinus /></span></button>`, /plus\/minus/],
    ['minus as text', `<button className="h-11 w-11">{'−'}</button>`, /plus\/minus/],
    ['minus five as text', `<button className="h-11 w-11">−5</button>`, /plus\/minus/],
  ])('%s', (_name, code, message) => {
    const result = lint(IMPORTS + code);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ severity: 2, messageId: 'tooMany' });
    expect(result[0].message).toMatch(message);
  });
});

describe('no false alarm', () => {
  it.each([
    ['the shared main button with layout classes', '<button className={`${primaryButtonStyle} min-h-12 w-full px-3! text-center`}>Save</button>'],
    ['an alias of the shared main button', 'const PRIMARY = `${primaryButtonLargeStyle} w-full`; <button className={`${PRIMARY} mt-3`}>Save</button>'],
    ['the shared segment', '<div className={segmentTrackStyle}><button className={on ? segmentSelectedStyle : segmentStyle}>Home</button></div>'],
    ['the shared link with its text size', '<button className={`${linkStyle} min-h-11 text-[14px]`}>More</button>'],
    ['no-underline and underline-offset', `<a href="/x" className="no-underline underline-offset-2">x</a>`],
    ['the word underline in a sentence', `const s = 'Please underline the well-known names.'; t('a.b', 'underline');`],
    ['the shared stepper', '<button className={`${stepperButtonStyle} text-sm`}>−5</button>;<button className={stepperButtonStyle}><HiMinus /></button>'],
    ['a stepper whose style comes from a prop', 'const Step = ({ cls }) => <button className={cls}><HiMinus /></button>;'],
    ['a plus that adds something', `<button className="h-11 w-11 s1-raised"><HiPlus /></button>`],
    ['a dash for "no value"', `<button className="h-11">–</button>`],
    ['a chosen chip (solid amber)', '<button className={on ? chipSelectedStyle : chipStyle}>U12</button>;<button className={on ? "bg-action" : "s1-ghost"}>U13</button>'],
    ['an amber dot', `<span className="h-2 w-2 rounded-full bg-action" />`],
  ])('%s', (_name, code) => {
    expect(lint(IMPORTS + code)).toEqual([]);
  });
});

describe('the ceiling', () => {
  const two = `<a href="/a" className="text-action underline">a</a>;\n<a href="/b" className="text-action underline">b</a>;`;

  it('lets the old ones be, stops one more, and names every line', () => {
    expect(ids(two, { textLink: { [FILE]: 2 } })).toEqual([]);
    const [report] = lint(two, { textLink: { [FILE]: 1 } });
    expect(report.message).toContain('has 2 (lines 1, 2), 1 allowed');
  });

  it('must be lowered when there are fewer', () => {
    expect(ids(two, { textLink: { [FILE]: 3 } })).toEqual(['lowerCeiling']);
    expect(ids('', { mainButton: { [FILE]: 1 } })).toEqual(['lowerCeiling']);
  });

  it('is per file and per control', () => {
    expect(ids(two, { textLink: { 'src/components/Other.tsx': 2 }, segment: { [FILE]: 0 } })).toEqual(['tooMany']);
  });

  it('never goes above the numbers of 2026-12-31 (lower these with the ceilings, never raise them)', () => {
    const totals = { mainButton: 37, segment: 11, textLink: 39, stepper: 0 };
    expect(Object.keys(VISUAL_CEILINGS).sort()).toEqual(Object.keys(totals).sort());
    for (const [kind, files] of Object.entries(VISUAL_CEILINGS)) {
      const sum = Object.values(files).reduce((a, b) => a + b, 0);
      expect({ kind, ok: sum <= totals[kind], sum }).toEqual({ kind, ok: true, sum });
    }
  });

  it('lists only files that exist', () => {
    const missing = Object.values(VISUAL_CEILINGS).flatMap(Object.keys).filter((f) => !existsSync(path.join(ROOT, f)));
    expect(missing).toEqual([]);
  });
});

/**
 * The project's real ESLint (the one `npm run lint` and CI run) with its real config.
 * @critical @integration
 */
describe('npm run lint', () => {
  const runEslint = (code) => {
    const args = ['node_modules/eslint/bin/eslint.js', '--stdin', '--stdin-filename', FILE, '--format', 'json'];
    try {
      return { code: 0, out: execFileSync(process.execPath, args, { cwd: ROOT, input: code, encoding: 'utf8' }) };
    } catch (error) {
      return { code: error.status, out: error.stdout };
    }
  };
  const component = (cls) => `export default function Example() {\n  return <button className="${cls}">Tallenna</button>;\n}\n`;

  it('fails on a new variant and passes without it', () => {
    const bad = runEslint(component('s1-primary h-12 rounded-full'));
    expect(bad.code).toBe(1);
    expect(JSON.parse(bad.out)[0].messages.map((m) => m.ruleId)).toEqual(['custom-hooks/no-new-control-variant']);
    expect(runEslint(component('s1-ghost h-12 rounded-full')).code).toBe(0);
  }, 60_000);
});
