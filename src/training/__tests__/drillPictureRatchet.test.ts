/**
 * T24 ratchet (owner 2026-12-18: "they keep coming"): a drill picture is never
 * rounded, and every small drill picture goes through the ONE shared component
 * (`DrillPicture`). Reads every .tsx under src/ with the TypeScript parser.
 *
 * The rules (heuristic, kept simple on purpose):
 * 1. The thumbnail primitives (`DrillDiagramThumb`, `NoDiagramThumb`,
 *    `FramedDrillThumb`) are rendered only inside `DrillPicture.tsx` (they are
 *    defined in `DrillDiagramBoard.tsx`). A new thumbnail must use DrillPicture.
 * 2. A drill picture element - `DrillPicture`, or one of the big-picture
 *    primitives `DisplayBoard`, `PhasedDiagram`, `DrillDiagramBoard`,
 *    `TrainingGrassBacking` - carries no `rounded*` class, and neither does a
 *    CLIPPING box (`overflow-hidden/clip/auto/scroll`) among its two nearest
 *    JSX ancestors (the boxes that would cut its corners; a rounded sheet with
 *    padding round the picture does not touch it). An
 *    ancestor with the drill card's own small corner (`drill-card`, owner r29
 *    O13) is allowed: that is the card, not the picture.
 * 3. No element with the `drill-pic` class has a `rounded*` class.
 *
 * Class text is read from string literals, template literals (their static
 * parts) and string literals inside `className={...}` expressions, so a
 * conditional `rounded-*` is caught as well.
 * @critical
 */
import fs from 'fs';
import path from 'path';
import ts from 'typescript';

const SRC = path.join(process.cwd(), 'src');
const PRIMITIVES = new Set(['DrillDiagramThumb', 'NoDiagramThumb', 'FramedDrillThumb']);
const PICTURES = new Set(['DrillPicture', 'DisplayBoard', 'PhasedDiagram', 'DrillDiagramBoard', 'TrainingGrassBacking']);
/** Where the primitives live: the board defines them, DrillPicture is the one place that renders them. */
const PRIMITIVE_HOME = new Set(['src/training/DrillDiagramBoard.tsx', 'src/training/DrillPicture.tsx']);
/** A box that clips its content (only a clipping box can cut a picture's corners). */
const CLIPS = /(^|\s)overflow-(?:[xy]-)?(?:hidden|clip|auto|scroll)(\s|$)/;
const ROUNDED = /(^|[\s:'"`!])rounded(?!-none\b)(-[\w[\].\/-]+)?(?=$|[\s'"`])/;

function tsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
      out.push(...tsxFiles(full));
    } else if (entry.name.endsWith('.tsx') && !/\.test\.tsx$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

type Jsx = ts.JsxElement | ts.JsxSelfClosingElement;

const tagOf = (node: Jsx): string => (ts.isJsxElement(node) ? node.openingElement.tagName : node.tagName).getText();
const attrsOf = (node: Jsx): ts.JsxAttributes => (ts.isJsxElement(node) ? node.openingElement.attributes : node.attributes);

/** Every static piece of class text in the element's className attribute. */
function classText(node: Jsx): string {
  const parts: string[] = [];
  for (const prop of attrsOf(node).properties) {
    if (!ts.isJsxAttribute(prop) || prop.name.getText() !== 'className' || !prop.initializer) continue;
    const visit = (n: ts.Node) => {
      if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) parts.push(n.text);
      else if (ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) parts.push(n.text);
      n.forEachChild(visit);
    };
    visit(prop.initializer);
  }
  return parts.join(' ');
}

const isRounded = (text: string) => ROUNDED.test(` ${text} `);

interface Finding {
  file: string;
  line: number;
  why: string;
}

function scan(file: string, text = fs.readFileSync(file, 'utf8')): Finding[] {
  const rel = path.relative(process.cwd(), file).split(path.sep).join('/');
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const findings: Finding[] = [];
  const at = (node: ts.Node, why: string) =>
    findings.push({ file: rel, line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, why });
  const walk = (node: ts.Node, ancestors: Jsx[]) => {
    let next = ancestors;
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = tagOf(node);
      const cls = classText(node);
      if (PRIMITIVES.has(tag) && !PRIMITIVE_HOME.has(rel)) at(node, `<${tag}> outside DrillPicture: use <DrillPicture>`);
      if (/(^|\s)drill-pic(\s|$)/.test(cls) && isRounded(cls)) at(node, 'a drill-pic element with a rounded class');
      if (PICTURES.has(tag)) {
        if (isRounded(cls)) at(node, `<${tag}> with a rounded class`);
        for (const up of ancestors.slice(-2)) {
          const upCls = classText(up);
          if (isRounded(upCls) && CLIPS.test(upCls) && !/(^|\s)drill-card(\s|$)/.test(upCls)) at(up, `<${tagOf(up)}> round a drill picture (<${tag}>) is rounded`);
        }
      }
      next = [...ancestors, node];
    }
    node.forEachChild((child) => walk(child, next));
  };
  walk(source, []);
  return findings;
}

describe('drill pictures are sharp and shared (T24 ratchet)', () => {
  const files = tsxFiles(SRC);
  const findings = files.flatMap((f) => scan(f));

  it('scans the app (sanity: the shared component and its users are found)', () => {
    expect(files.some((f) => f.endsWith(path.join('training', 'DrillPicture.tsx')))).toBe(true);
    const users = files.filter((f) => /<DrillPicture\b/.test(fs.readFileSync(f, 'utf8')));
    expect(users.length).toBeGreaterThanOrEqual(8);
  });

  it('no drill picture outside DrillPicture and none rounded', () => {
    expect(findings.map((f) => `${f.file}:${f.line} ${f.why}`)).toEqual([]);
  });

  it('the heuristic catches a rounded picture, a rounded wrapper and a stray primitive', () => {
    const probe = path.join(SRC, 'training', 'Probe.tsx');
    const text = [
        'export const A = () => <span className="drill-pic rounded-lg" />;',
        'export const B = () => <div className={`overflow-hidden ${x ? "rounded-[8px]" : ""}`}><DisplayBoard /></div>;',
        'export const C = () => <DrillDiagramThumb diagram={null} />;',
        'export const D = () => <DrillPicture className="sm:rounded-xl" diagram={null} />;',
        'export const E = () => <li className="drill-card overflow-hidden"><DrillPicture diagram={null} /></li>;',
    ].join('\n');
    expect(scan(probe, text).map((f) => f.line)).toEqual([1, 2, 3, 4]);
  });
});

describe('DrillPicture drops rounding from its className', () => {
  it('sharpClassName removes every rounded utility, variants included', async () => {
    const { sharpClassName } = await import('../DrillPicture');
    expect(sharpClassName('w-14 rounded-lg h-10 sm:rounded-[8px] !rounded-full rounded')).toBe('w-14 h-10');
    expect(sharpClassName(undefined)).toBe('');
  });
});
