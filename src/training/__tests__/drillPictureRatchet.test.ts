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
 * 4. A component declared in the same file that draws a picture (e.g. a
 *    `KeyFrame` or `ConceptThumb` helper) counts as a picture where it is used,
 *    so its wrappers are checked by rule 2 as well.
 * 5. Pelikirja (`src/playbook/`, owner 2026-12-23: concept cards are exercise
 *    cards): a concept picture goes through `DrillPicture` or `ConceptBoard`
 *    (the board primitives are rendered only in `ConceptBoard.tsx`), and a
 *    rounded box among a concept picture's three nearest JSX ancestors must be
 *    the drill card's own small corner (`drill-card`), clipping or not.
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
const BOARDS = ['DisplayBoard', 'PhasedDiagram', 'DrillDiagramBoard', 'TrainingGrassBacking'];
const PICTURES = new Set(['DrillPicture', 'ConceptBoard', ...BOARDS]);
/** Pelikirja: the one file that renders a board primitive (the concept's animated board). */
const CONCEPT_BOARD_HOME = 'src/playbook/ConceptBoard.tsx';
const DRILL_CARD = /(^|\s)drill-card(\s|$)/;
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

/** Components declared in the file whose JSX draws a picture: where they are used, they are pictures too (rule 4). */
function localPictures(source: ts.SourceFile): Set<string> {
  const found = new Set<string>();
  const draws = (node: ts.Node, pictures: Set<string>): boolean => {
    if ((ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) && pictures.has(tagOf(node))) return true;
    return !!node.forEachChild((child) => (draws(child, pictures) ? true : undefined));
  };
  const declared: Array<[string, ts.Node]> = [];
  source.forEachChild((stmt) => {
    if (ts.isFunctionDeclaration(stmt) && stmt.name) declared.push([stmt.name.text, stmt]);
    else if (ts.isVariableStatement(stmt))
      for (const d of stmt.declarationList.declarations) if (ts.isIdentifier(d.name) && d.initializer) declared.push([d.name.text, d.initializer]);
  });
  // A helper may wrap a helper: repeat until nothing new is found.
  for (let grew = true; grew; ) {
    grew = false;
    const all = new Set([...PICTURES, ...found]);
    for (const [name, body] of declared) {
      if (all.has(name) || !/^[A-Z]/.test(name) || !draws(body, all)) continue;
      found.add(name);
      grew = true;
    }
  }
  return found;
}

function scan(file: string, text = fs.readFileSync(file, 'utf8')): Finding[] {
  const rel = path.relative(process.cwd(), file).split(path.sep).join('/');
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const pictures = new Set([...PICTURES, ...localPictures(source)]);
  const playbook = rel.startsWith('src/playbook/');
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
      if (playbook && BOARDS.includes(tag) && rel !== CONCEPT_BOARD_HOME) at(node, `<${tag}> in Pelikirja outside ConceptBoard: use <DrillPicture> or <ConceptBoard>`);
      if (pictures.has(tag)) {
        if (isRounded(cls)) at(node, `<${tag}> with a rounded class`);
        for (const up of ancestors.slice(-2)) {
          const upCls = classText(up);
          if (isRounded(upCls) && CLIPS.test(upCls) && !DRILL_CARD.test(upCls)) at(up, `<${tagOf(up)}> round a drill picture (<${tag}>) is rounded`);
        }
        if (playbook)
          for (const up of ancestors.slice(-3)) {
            const upCls = classText(up);
            if (isRounded(upCls) && !CLIPS.test(upCls) && !DRILL_CARD.test(upCls))
              at(up, `<${tagOf(up)}> round a concept picture (<${tag}>) is rounded: a concept card is a drill-card (5 px)`);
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

  it('Pelikirja: a helper picture in a rounded box, a rounded concept card and a stray board are caught', () => {
    const probe = path.join(SRC, 'playbook', 'Probe.tsx');
    const text = [
      'const KeyFrame = () => <DrillPicture shape="frame" diagram={null} />;',
      'export const A = () => <span className="block overflow-hidden rounded-xl"><KeyFrame /></span>;',
      'export const B = () => <button className={`s1-raised flex rounded-[22px] p-3`}><span className="block"><KeyFrame /></span></button>;',
      'export const C = () => <div><DrillDiagramBoard diagram={d} width={300} /></div>;',
      'export const D = () => <li className="drill-card s1-raised overflow-hidden"><button className="flex p-3"><span className="block"><KeyFrame /></span></button></li>;',
      'export const E = () => <div className="flex justify-center"><div role="group"><ConceptBoard concept={c} index={0} width={300} /></div></div>;',
    ].join('\n');
    expect(scan(probe, text).map((f) => f.line)).toEqual([2, 3, 4]);
  });
});

describe('DrillPicture drops rounding from its className', () => {
  it('sharpClassName removes every rounded utility, variants included', async () => {
    const { sharpClassName } = await import('../DrillPicture');
    expect(sharpClassName('w-14 rounded-lg h-10 sm:rounded-[8px] !rounded-full rounded')).toBe('w-14 h-10');
    expect(sharpClassName(undefined)).toBe('');
  });
});
