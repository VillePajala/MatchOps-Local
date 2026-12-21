/**
 * Cuts every recording into captioned clips and joins them into the hero.
 * Usage: node render/encode.mjs [--style phone|plain|wide] [--intro-name intro] [--no-clips] [--out out/hero] [--assets out] [--music track.mp3] [--music-lufs -18] [--wide] [--wide-name 16x9] [--lang fi|en] [--name hero]
 *  --out is one video's folder (its rec-*.json, captions and clips); --assets holds the shared intro/end/phone frames.
 *  - marks are wall-clock; the screencast file runs slightly slow, so each recording's marks are
 *    scaled by (file length / measured length) before cutting;
 *  - a clip id with a caption gets the caption overlay, one without becomes a plain transition;
 *  - 'phone' composites the recording into the phone frame (out/phone-under|over.png) first;
 *  - 'wide' is a 16:9 (1920x1080) render: the framed phone on the left, the caption large on the right
 *    (captions.py --style wide), the intro and end cards centred on the navy. Superseded for the training videos:
 *    their 16:9 files are the phone render centred on navy (--style phone --wide --wide-name wide);
 *  - --intro-name picks the intro card (intro.png, or a video's own such as intro-treenit.png); --no-clips skips
 *    the per-caption clips and writes only the joined video;
 *  - --edit edit.json trims the joined video per caption id: { "5.4": { "speed": 1.5, "in": 0.5, "out": 9 }, "2.5": { "drop": true } }
 *    ("in"/"out" are seconds into that caption's own window before the speed-up; dropped ids and their
 *    captions leave the joined video; the per-caption clips stay untouched); an id may also take a list of such parts
 *    ([{ "out": 6 }, { "in": 6, "speed": 2.5 }]: a moment held at 1x, then the rest faster);
 *  - --caption-hold 3: each caption fades in where its id starts, stays 3 s at full strength and fades out
 *    (0.25 s fades), instead of running to the end of its id's window; the rest of the window plays clean
 *    (feature captions: one caption per group of ids, the group's later ids have none);
 *  - the joined video is encoded at crf 21 (slow, tune film) so the grass keeps its texture; a
 *    music phone video stays well under 25 MB.
 */
import fs from 'node:fs'; import path from 'node:path'; import { execFileSync } from 'node:child_process';
const ffmpeg = (await import('ffmpeg-static')).default;
const ROOT = new URL('..', import.meta.url).pathname;
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > -1 ? process.argv[i + 1] : d; };
const style = arg('--style', 'phone'); const music = arg('--music', null); const musicLufs = Number(arg('--music-lufs', '-18')); const OUT = path.resolve(ROOT, arg('--out', 'out/hero')); const ASSETS = path.resolve(ROOT, arg('--assets', 'out')); const LANG = arg('--lang', 'fi'); const SFX = LANG === 'fi' ? '' : `-${LANG}`; const NAME = arg('--name', path.basename(OUT)); const CLIPS = path.join(OUT, `clips-${style}`);
const run = (args) => execFileSync(ffmpeg, ['-y', '-hide_banner', '-loglevel', 'error', ...args]);
const durationOf = (p) => { try { execFileSync(ffmpeg, ['-hide_banner', '-i', p], { stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(String(e.stderr)); if (m) return (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]); } return null; };
const enc = ['-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-r', '30', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'];
const EDIT = arg('--edit', null) ? JSON.parse(fs.readFileSync(path.resolve(ROOT, arg('--edit')), 'utf8')) : {};
const HOLD = arg('--caption-hold', null) != null ? Number(arg('--caption-hold')) : null;
// --join xfade (default): recordings, the intro and the end card cross-fade into each other (0.3 s; 0.5 s out of the
// intro), and a gap the edit list cuts inside a recording (a dropped loading screen) cross-fades too, so nothing ever
// dips to navy mid-video (owner r38: the dips read as black flicker). --join dip keeps the old navy dips.
const JOIN = arg('--join', 'xfade'); const XF = Number(arg('--xfade', '0.3')); const XF_INTRO = 0.5;
const PHONE = style === 'phone' || style === 'wide'; const INTRO = arg('--intro-name', 'intro'); const WIDE_X = 180;
const G = PHONE ? JSON.parse(fs.readFileSync(path.join(ASSETS, 'phone-geom.json'), 'utf8')) : null;
// The screen layer (the app's own full-screen flashes included) is clipped to the phone screen's rounded corners:
// a square screen corner otherwise shows past the bezel's outer curve (owner r38). Mask from frame-assets.py.
const MASK_PNG = path.join(ASSETS, 'phone-screen-mask.png');
const SCREEN_MASK = fs.existsSync(MASK_PNG) ? `,format=rgba[phm];movie='${MASK_PNG}',format=gray[mk];[phm][mk]alphamerge` : '';
const segs = [];
for (const f of fs.readdirSync(OUT).filter(f => f.startsWith('rec-') && f.endsWith('.json'))) {
  const r = JSON.parse(fs.readFileSync(path.join(OUT, f), 'utf8')); const D = durationOf(r.path); const wall = r.segs[r.segs.length - 1].end; const k = D && wall ? D / wall : 1;
  console.log(f, 'file', D?.toFixed(1), 'wall', wall.toFixed(1), 'scale', k.toFixed(3));
  for (const s of r.segs) segs.push({ ...s, start: s.start * k, end: s.end * k, path: r.path });
}
segs.sort((a, b) => a.id - b.id);
fs.mkdirSync(CLIPS, { recursive: true });
const fileId = (id) => { const s = String(id); return s.includes('.') ? s.split('.')[0].padStart(2, '0') + '_' + s.split('.')[1] : s.padStart(2, '0'); };
const card = style === 'wide' ? 'scale=-2:1080,pad=1920:1080:(ow-iw)/2:0:color=0x0b1220,' : '';
run(['-loop', '1', '-i', path.join(ASSETS, `${INTRO}${SFX}.png`), '-t', '3.2', '-vf', `${card}fade=t=in:st=0:d=0.5:color=0x0b1220,fade=t=out:st=2.5:d=0.7:color=0x0b1220,format=yuv420p`, ...enc, path.join(CLIPS, 'scene00.mp4')]);
if (JOIN === 'xfade') { run(['-loop', '1', '-i', path.join(ASSETS, `${INTRO}${SFX}.png`), '-t', '3.2', '-vf', `${card}fade=t=in:st=0:d=0.5:color=0x0b1220,format=yuv420p`, ...enc, path.join(CLIPS, 'intro-x.mp4')]);
  run(['-loop', '1', '-i', path.join(ASSETS, `end${SFX}.png`), '-t', '3', '-vf', `${card}format=yuv420p`, ...enc, path.join(CLIPS, 'end-x.mp4')]); }
const list = ['scene00.mp4'];
for (const s of process.argv.includes('--no-clips') ? [] : segs) {
  const out = `scene${fileId(s.id)}.mp4`; const cap = path.join(OUT, `cap_${style}_${String(s.id).replace('.', '_')}.png`); const fade = s.id === 1 ? ',fade=t=in:st=0:d=0.7' : '';
  const inputs = ['-ss', s.start.toFixed(2), '-to', s.end.toFixed(2), '-i', s.path]; let chain;
  if (PHONE) { inputs.push('-loop', '1', '-i', path.join(ASSETS, 'phone-under.png'), '-i', path.join(ASSETS, 'phone-over.png')); chain = `[0:v]scale=${G.SW}:${G.SH}${SCREEN_MASK}[ph];[1:v][ph]overlay=${G.SX}:${G.SY}:shortest=1[v1];[v1][2:v]overlay=0:0${style === 'wide' ? `,scale=-2:1080,pad=1920:1080:${WIDE_X}:0:color=0x0b1220` : ''}[v2]`; }
  else chain = `[0:v]scale=-2:1920,pad=1080:1920:(ow-iw)/2:0:color=0x0b1220[v2]`;
  const capIdx = inputs.filter(a => a === '-i').length;
  if (fs.existsSync(cap)) { inputs.push('-i', cap); chain += `;[v2][${capIdx}:v]overlay=0:0[v3]`; } else chain += `;[v2]null[v3]`;
  chain += `;[v3]null${fade},format=yuv420p[out]`;
  run([...inputs, '-filter_complex', chain, '-map', '[out]', ...enc, path.join(CLIPS, out)]); list.push(out);
}
run(['-loop', '1', '-i', path.join(ASSETS, `end${SFX}.png`), '-t', '3', '-vf', `${card}fade=t=in:st=0:d=0.5:color=0x0b1220,format=yuv420p`, ...enc, path.join(CLIPS, 'scene99.mp4')]); list.push('scene99.mp4');
fs.writeFileSync(path.join(CLIPS, 'clips.txt'), list.map(p => `file '${p}'`).join('\n'));

/**
 * The joined hero is NOT the clips glued together: a cut at every caption duplicates or drops a
 * frame and pops the band, which reads as a flicker. Instead each recording is rendered in one
 * pass with its captions switched on by time (each band fades over 0.25 s), and the only cuts are
 * where the recordings themselves change, softened by a short dip to the navy background.
 */
const recs = []; for (const s of segs) { let r = recs.find(x => x.path === s.path); if (!r) { r = { path: s.path, segs: [] }; recs.push(r); } r.segs.push(s); }
recs.sort((a, b) => a.segs[0].id - b.segs[0].id);
const parts = ['scene00.mp4'];
recs.forEach((r, ri) => {
  const f2 = (x) => x.toFixed(2);
  // --edit: keep each caption's window (trimmed, sped up) and lay them end to end; t0/t1 bound the source read.
  const kept = r.segs.filter(sg => !(EDIT[String(sg.id)] && !Array.isArray(EDIT[String(sg.id)]) && EDIT[String(sg.id)].drop)); if (!kept.length) return;
  const t0 = kept[0].start, t1 = kept[kept.length - 1].end; let pos = 0; const pieces = [];
  // An id's entry may also be a list of parts, each with its own in / out / speed (a held moment at 1x, the rest sped up).
  let prevB = null;
  for (const sg of kept) { const ee = EDIT[String(sg.id)] || {}; sg.wStart = null;
    for (const e of Array.isArray(ee) ? ee : [ee]) { const sp = e.speed || 1; const a = sg.start + (e.in || 0), b = Math.min(sg.end, e.out != null ? sg.start + e.out : sg.end);
      if (b > a) { const xf = JOIN === 'xfade' && prevB != null && a - t0 > prevB + 0.05; const at = xf ? pos - XF : pos; if (sg.wStart == null) sg.wStart = at;
        pieces.push({ sg, a: a - t0, b: b - t0, sp, at, xf }); pos = at + (b - a) / sp; prevB = b - t0; } }
    if (sg.wStart == null) sg.wStart = pos; sg.wEnd = pos; }
  const D = pos;
  const inputs = ['-ss', f2(t0), '-to', f2(t1), '-i', r.path]; let chain, n = 1;
  // Contiguous pieces are concatenated; a piece after a gap (a dropped id) cross-fades over the one before it.
  let src = pieces.map((p, i) => `[0:v]trim=start=${f2(p.a)}:end=${f2(p.b)},setpts=(PTS-STARTPTS)/${p.sp},fps=30,settb=AVTB[p${i}]`).join(';');
  { let curL = '[p0]', curD = (pieces[0].b - pieces[0].a) / pieces[0].sp;
    for (let i = 1; i < pieces.length; i++) { const d = (pieces[i].b - pieces[i].a) / pieces[i].sp;
      if (pieces[i].xf) { src += `;${curL}[p${i}]xfade=transition=fade:duration=${XF}:offset=${f2(curD - XF)}[j${i}]`; curD += d - XF; }
      else { src += `;${curL}[p${i}]concat=n=2:v=1:a=0[j${i}]`; curD += d; }
      curL = `[j${i}]`; }
    src += `;${curL}fps=30[src]`; }
  if (PHONE) { inputs.push('-loop', '1', '-t', f2(D), '-i', path.join(ASSETS, 'phone-under.png'), '-i', path.join(ASSETS, 'phone-over.png')); chain = `${src};[src]scale=${G.SW}:${G.SH}${SCREEN_MASK}[ph];[1:v][ph]overlay=${G.SX}:${G.SY}:shortest=1[v1];[v1][2:v]overlay=0:0${style === 'wide' ? `,scale=-2:1080,pad=1920:1080:${WIDE_X}:0:color=0x0b1220` : ''}[v]`; n = 3; }
  else chain = `${src};[src]scale=-2:1920,pad=1080:1920:(ow-iw)/2:0:color=0x0b1220[v]`;
  const fin = JOIN === 'xfade' ? 0 : ri === 0 ? 0.7 : 0.3, fout = JOIN === 'xfade' ? 0 : 0.3;
  let cur = '[v]', k = 0;
  const capOf = (sg) => path.join(OUT, `cap_${style}_${String(sg.id).replace('.', '_')}.png`);
  for (const [si, s] of kept.entries()) {
    const cap = capOf(s); if (!fs.existsSync(cap)) continue;
    // A held caption never runs into the next caption's band (two captions a few seconds apart, e.g. 9 and 9.2).
    const nextCap = kept.slice(si + 1).find((x) => fs.existsSync(capOf(x)));
    // Each band is generated only for its own window and shifted into place: looping every band over the
    // whole recording ran ffmpeg out of memory once a recording carried ten or more captions.
    const a = s.wStart, b = HOLD != null ? Math.min(s.wStart + HOLD + 0.5, D - fout, nextCap ? nextCap.wStart : Infinity) : s.wEnd; const idx = n++; inputs.push('-loop', '1', '-framerate', '30', '-t', f2(b - a), '-i', cap);
    chain += `;[${idx}:v]format=rgba,fade=t=in:st=0:d=0.25:alpha=1,fade=t=out:st=${f2(b - a - 0.25)}:d=0.25:alpha=1,setpts=PTS+${f2(a)}/TB[c${k}];${cur}[c${k}]overlay=0:0:eof_action=pass[o${k}]`; cur = `[o${k}]`; k++;
  }
  chain += fin || fout ? `;${cur}fade=t=in:st=0:d=${fin}:color=0x0b1220,fade=t=out:st=${f2(D - fout)}:d=${fout}:color=0x0b1220,format=yuv420p[out]` : `;${cur}format=yuv420p[out]`;
  run([...inputs, '-filter_complex', chain, '-map', '[out]', '-t', f2(D), ...enc, path.join(CLIPS, `part${ri}.mp4`)]); parts.push(`part${ri}.mp4`);
  console.log('part', ri, path.basename(r.path), f2(D) + ' s', k + ' captions');
});
parts.push('scene99.mp4');
fs.writeFileSync(path.join(CLIPS, 'list.txt'), parts.map(p => `file '${p}'`).join('\n'));
const hero = path.join(OUT, `matchops-${NAME}-${style}${SFX}.mp4`);
const fin = ['-c:v', 'libx264', '-preset', 'slow', '-crf', '21', '-tune', 'film', '-pix_fmt', 'yuv420p', '-r', '30', '-movflags', '+faststart', hero];
if (JOIN === 'xfade') {
  // intro -> part0 -> ... -> end, each join a cross-fade (no navy between them).
  const files = ['intro-x.mp4', ...parts.slice(1, -1), 'end-x.mp4'].map((f) => path.join(CLIPS, f)); const ins = files.flatMap((f) => ['-i', f]);
  let chain = files.map((_, i) => `[${i}:v]fps=30,settb=AVTB,format=yuv420p[s${i}]`).join(';'); let curL = '[s0]', curD = durationOf(files[0]);
  for (let i = 1; i < files.length; i++) { const x = i === 1 ? XF_INTRO : XF; chain += `;${curL}[s${i}]xfade=transition=fade:duration=${x}:offset=${(curD - x).toFixed(3)}[x${i}]`; curD += durationOf(files[i]) - x; curL = `[x${i}]`; }
  run([...ins, '-filter_complex', chain, '-map', curL, ...fin]);
} else run(['-f', 'concat', '-safe', '0', '-i', path.join(CLIPS, 'list.txt'), ...fin]);
console.log('clips', list.length, '->', hero, (fs.statSync(hero).size / 1e6).toFixed(1) + ' MB', durationOf(hero)?.toFixed(1) + ' s');

/**
 * Music bed under the joined hero (the clips stay silent; social apps add their own sound).
 * The track is repeated with a 2 s crossfade until it outlasts the video, trimmed, fades in over the
 * intro and out over the end card, and is levelled to --music-lufs so any source lands at the same
 * loudness. Video stream is copied, so this is quick. Output: <hero>-music.mp4.
 */
if (music) {
  const D = durationOf(hero); const L = durationOf(music); const XF = 2;
  if (!D || !L) throw new Error('cannot read durations for the music mix');
  let n = 1; while (n * L - (n - 1) * XF < D) n++;
  const inputs = ['-i', hero]; for (let i = 0; i < n; i++) inputs.push('-i', music);
  let chain = ''; let last = '[1:a]';
  for (let i = 2; i <= n; i++) { chain += `${last}[${i}:a]acrossfade=d=${XF}:c1=tri:c2=tri[x${i}];`; last = `[x${i}]`; }
  chain += `${last}atrim=0:${D.toFixed(2)},asetpts=PTS-STARTPTS,loudnorm=I=${musicLufs}:TP=-1.5:LRA=11,afade=t=in:st=0:d=2.5,afade=t=out:st=${(D - 3).toFixed(2)}:d=3[a]`;
  const out = hero.replace(/\.mp4$/, '-music.mp4');
  run([...inputs, '-filter_complex', chain, '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-shortest', out]);
  console.log('music', path.basename(music), `x${n}`, '->', out, (fs.statSync(out).size / 1e6).toFixed(1) + ' MB');
}

/**
 * --wide: a 16:9 copy (1920x1080) of the finished video for YouTube and slides - the phone canvas
 * scaled to full height on the navy ground. Made from the music version when there is one.
 * --wide-name sets the file name's middle part (default 16x9: matchops-<video>-16x9[-en][-music].mp4;
 * the training videos use 'wide': matchops-treenit-wide.mp4). --wide-size WxH sets its size (default 1920x1080).
 */
if (process.argv.includes('--wide')) {
  const src = music ? hero.replace(/\.mp4$/, '-music.mp4') : hero;
  const out = path.join(OUT, `matchops-${NAME}-${arg('--wide-name', '16x9')}${SFX}${music ? '-music' : ''}.mp4`);
  const [WW, WH] = arg('--wide-size', '1920x1080').split('x').map(Number); // --wide-size 1280x720: the channel's wide copy
  run(['-i', src, '-vf', `scale=-2:${WH},pad=${WW}:${WH}:(ow-iw)/2:0:color=0x0b1220,format=yuv420p`, '-c:v', 'libx264', '-preset', 'medium', '-crf', '24', '-r', '30', '-c:a', 'copy', '-movflags', '+faststart', out]);
  console.log('wide ->', out, (fs.statSync(out).size / 1e6).toFixed(1) + ' MB');
}
