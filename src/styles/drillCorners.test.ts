import * as fs from 'fs';
import * as path from 'path';

/**
 * r29 O13 (owner 2026-12-17, variant C as a guiding principle): a drill card has a 5 px corner
 * and a drill picture is sharp. The shared token and classes live in globals.css, unlayered so
 * they win over a rounded-* utility; r29 O9's one-screen run view height lives there too.
 */
describe('drill corners and the one-screen run view (globals.css)', () => {
  const css = fs.readFileSync(path.join(process.cwd(), 'src/app/globals.css'), 'utf8');
  const unlayered = css.slice(css.lastIndexOf('\n}\n', css.indexOf('--drill-card-radius')));

  it('defines --drill-card-radius: 5px and uses it for .drill-card', () => {
    expect(css).toMatch(/--drill-card-radius:\s*5px;/);
    expect(css).toMatch(/\.drill-card\s*\{\s*border-radius:\s*var\(--drill-card-radius\);/);
  });

  it('makes a .drill-pic sharp', () => {
    expect(css).toMatch(/\.drill-pic\s*\{\s*border-radius:\s*0;/);
  });

  it('keeps the classes outside any @layer (they must beat the utilities)', () => {
    expect(unlayered).not.toMatch(/@layer/);
  });

  it('sizes the run view to the visible height: 100vh, then 100dvh', () => {
    expect(css).toMatch(/\.run-one-screen\s*\{\s*height:\s*100vh;\s*height:\s*100dvh;/);
  });
});
