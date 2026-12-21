/**
 * A short cut (Shorts, Reels) from a video's existing recordings: picked, trimmed clips, each with its own
 * caption, joined with a short dip to navy, then the end card. No intro card (the first frame is the app).
 * Usage: node render/cut.mjs --src out/treenit --out out/treenit-short --picks picks.json [--lang fi|en] [--name treenit-short]
 *  picks.json: [{ "key": "a", "id": 3, "in": 0, "out": 2.5 }, ...] - `id` is a caption mark of the source video,
 *  `in` / `out` seconds from that mark's start (out may run past the mark's end, into the next one), optional `speed`
 *  (1.5 = played 1.5x faster); --assets holds the phone frame and the end card (default out/);
 *  the captions are `captions.json` in --out keyed by `key` (render/captions.py --style phone --out <out>); a pick
 *  without a caption plays clean. --caption-hold 3: a caption stays 3 s at full strength after its 0.25 s fade-in,
 *  then fades out (or at the pick's end, if that comes first).
 */
import fs from 'node:fs'; import path from 'node:path'; import { execFileSync } from 'node:child_process';
const ffmpeg = (await import('ffmpeg-static')).default;
const ROOT = new URL('..', import.meta.url).pathname;
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > -1 ? process.argv[i + 1] : d; };
const SRC = path.resolve(ROOT, arg('--src', 'out/treenit')); const OUT = path.resolve(ROOT, arg('--out', 'out/treenit-short')); const ASSETS = path.resolve(ROOT, arg('--assets', 'out'));
const HOLD = arg('--caption-hold', null) != null ? Number(arg('--caption-hold')) : null;
// --join xfade (default): the picks and the end card cross-fade into each other (0.3 s) instead of dipping to navy.
const JOIN = arg('--join', 'xfade'); const XF = 0.3;
const LANG = arg('--lang', 'fi'); const SFX = LANG === 'fi' ? '' : `-${LANG}`; const NAME = arg('--name', path.basename(OUT));
const picks = JSON.parse(fs.readFileSync(path.resolve(ROOT, arg('--picks', 'picks.json')), 'utf8'));
const run = (args) => execFileSync(ffmpeg, ['-y', '-hide_banner', '-loglevel', 'error', ...args]);
const durationOf = (p) => { try { execFileSync(ffmpeg, ['-hide_banner', '-i', p], { stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(String(e.stderr)); if (m) return (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]); } return null; };
const enc = ['-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-r', '30', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'];
const G = JSON.parse(fs.readFileSync(path.join(ASSETS, 'phone-geom.json'), 'utf8'));
// The screen layer (the app's own full-screen flashes included) is clipped to the phone screen's rounded corners:
// a square screen corner otherwise shows past the bezel's outer curve (owner r38). Mask from frame-assets.py.
const MASK_PNG = path.join(ASSETS, 'phone-screen-mask.png');
const SCREEN_MASK = fs.existsSync(MASK_PNG) ? `,format=rgba[phm];movie='${MASK_PNG}',format=gray[mk];[phm][mk]alphamerge` : '';
const segs = [];
for (const f of fs.readdirSync(SRC).filter((f) => f.startsWith('rec-') && f.endsWith('.json'))) {
  const r = JSON.parse(fs.readFileSync(path.join(SRC, f), 'utf8')); const D = durationOf(r.path); const k = D / r.segs[r.segs.length - 1].end;
  for (const s of r.segs) segs.push({ ...s, start: s.start * k, end: s.end * k, path: r.path });
}
const DIR = path.join(OUT, 'cut'); fs.mkdirSync(DIR, { recursive: true }); const parts = [];
picks.forEach((p, i) => {
  const s = segs.find((x) => String(x.id) === String(p.id)); if (!s) throw new Error(`no mark ${p.id} in ${SRC}`);
  const t0 = s.start + (p.in ?? 0), S = (p.out ?? (s.end - s.start)) - (p.in ?? 0), sp = p.speed || 1, D = S / sp; const f2 = (x) => x.toFixed(2);
  const inputs = ['-ss', f2(t0), '-t', f2(S), '-i', s.path, '-loop', '1', '-t', f2(D), '-i', path.join(ASSETS, 'phone-under.png'), '-i', path.join(ASSETS, 'phone-over.png')];
  let chain = `[0:v]setpts=(PTS-STARTPTS)/${sp},fps=30,scale=${G.SW}:${G.SH}${SCREEN_MASK}[ph];[1:v][ph]overlay=${G.SX}:${G.SY}:shortest=1[v1];[v1][2:v]overlay=0:0[v]`;
  const cap = path.join(OUT, `cap_phone_${p.key}.png`); let cur = '[v]';
  if (fs.existsSync(cap)) { inputs.push('-loop', '1', '-framerate', '30', '-t', f2(D), '-i', cap); chain += `;[3:v]format=rgba,fade=t=in:st=${JOIN === 'xfade' && i > 0 ? 0.35 : 0.15}:d=0.25:alpha=1,fade=t=out:st=${f2(HOLD != null ? Math.min((JOIN === 'xfade' && i > 0 ? 0.6 : 0.4) + HOLD, D - 0.4) : D - 0.4)}:d=0.25:alpha=1[c];[v][c]overlay=0:0[o]`; cur = '[o]'; }
  chain += JOIN === 'xfade' ? `;${cur}${i === 0 ? 'fade=t=in:st=0:d=0.15:color=0x0b1220,' : ''}format=yuv420p[out]` : `;${cur}fade=t=in:st=0:d=${i === 0 ? 0.15 : 0.3}:color=0x0b1220,fade=t=out:st=${f2(D - 0.3)}:d=0.3:color=0x0b1220,format=yuv420p[out]`;
  const out = path.join(DIR, `pick${i}.mp4`); run([...inputs, '-filter_complex', chain, '-map', '[out]', '-t', f2(D), ...enc, out]); parts.push(out);
  console.log('pick', p.key, p.id, f2(D) + ' s');
});
const end = path.join(DIR, 'end.mp4'); run(['-loop', '1', '-i', path.join(ASSETS, `end${SFX}.png`), '-t', '3', '-vf', JOIN === 'xfade' ? 'format=yuv420p' : 'fade=t=in:st=0:d=0.5:color=0x0b1220,format=yuv420p', ...enc, end]); parts.push(end);
fs.writeFileSync(path.join(DIR, 'list.txt'), parts.map((p) => `file '${p}'`).join('\n'));
const video = path.join(OUT, `matchops-${NAME}-phone${SFX}.mp4`);
const fin = ['-c:v', 'libx264', '-preset', 'slow', '-crf', '21', '-tune', 'film', '-pix_fmt', 'yuv420p', '-r', '30', '-movflags', '+faststart', video];
if (JOIN === 'xfade') {
  const ins = parts.flatMap((f) => ['-i', f]); let chain = parts.map((_, i) => `[${i}:v]fps=30,settb=AVTB,format=yuv420p[s${i}]`).join(';'); let curL = '[s0]', curD = durationOf(parts[0]);
  for (let i = 1; i < parts.length; i++) { chain += `;${curL}[s${i}]xfade=transition=fade:duration=${XF}:offset=${(curD - XF).toFixed(3)}[x${i}]`; curD += durationOf(parts[i]) - XF; curL = `[x${i}]`; }
  run([...ins, '-filter_complex', chain, '-map', curL, ...fin]);
} else run(['-f', 'concat', '-safe', '0', '-i', path.join(DIR, 'list.txt'), ...fin]);
console.log('->', video, (fs.statSync(video).size / 1e6).toFixed(1) + ' MB', durationOf(video)?.toFixed(1) + ' s');
