"""Caption overlays from <video>/captions.json: a rounded band that hugs its text, bottom third of the screen.
A caption is a string, or {"text": ..., "pos": "top"} to sit over the modal header instead ("upper": just below
the drill editor's top bar, so the phase bar stays visible); use "top" when the
action happens in the lower half (forms), so the band never covers what the cursor is doing.
Style 'plain' draws for the full 1080x1920 canvas; 'phone' draws inside the phone screen from phone-geom.json.
Style 'wide' (16:9, 1920x1080) puts the phone on the left and the caption, large, in the free space on the right
(no band over the app); 'pos' is ignored there.
Usage: python3 render/captions.py [--style plain|phone|wide]"""
import argparse, json, os
from PIL import Image, ImageDraw, ImageFont
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); OUT = os.path.join(os.environ.get('PROMO_OUT') or ROOT, 'out')  # PROMO_OUT: render outside the repo (see README)
ap = argparse.ArgumentParser(); ap.add_argument('--style', default='phone'); ap.add_argument('--out', default=os.path.join(OUT, 'hero'), help='video folder holding captions.json; the PNGs land there too'); args = ap.parse_args()
VID = os.path.abspath(args.out)
W, H = 1080, 1920; caps = json.load(open(os.path.join(VID, 'captions.json')))
if args.style == 'wide':
    WW, WH = 1920, 1080; X0, X1 = 860, 1800; size, lh = 74, 86; font = ImageFont.truetype(os.path.join(ROOT, 'assets', 'Rajdhani-Bold.ttf'), size)
    for k, cap in caps.items():
        text = cap if isinstance(cap, str) else cap['text']
        im = Image.new('RGBA', (WW, WH), (0, 0, 0, 0)); d = ImageDraw.Draw(im); lines, cur = [], ''
        for w in text.split():
            t = (cur + ' ' + w).strip()
            if d.textlength(t, font=font) > X1 - X0 and cur: lines.append(cur); cur = w
            else: cur = t
        lines.append(cur); h = lh * len(lines); y0 = (WH - h) // 2
        d.rounded_rectangle((X0 - 6, y0 - 34, X0 + 90, y0 - 26), radius=4, fill=(251, 191, 36, 255))  # the amber rule above the text
        for i, l in enumerate(lines): d.text((X0, y0 + i * lh), l, font=font, fill=(255, 255, 255, 255))
        im.save(os.path.join(VID, f'cap_wide_{k.replace(".", "_")}.png'))
    print('captions ok', len(caps), 'wide'); raise SystemExit
if args.style == 'phone':
    G = json.load(open(os.path.join(OUT, 'phone-geom.json'))); size, wrap_w, box_max, bottom, lh, pad = 48, 680, G['SW'] - 60, G['SY'] + G['SH'] - 230, 58, 20; top = G['SY'] + 36; upper = G['SY'] + round(G['SH'] * 0.095)  # 'upper': just below the drill editor's top bar (undo, phases, Valmis)
else:
    size, wrap_w, box_max, bottom, lh, pad = 52, 860, 920, H - 260, 62, 22; top = 120; upper = 200
font = ImageFont.truetype(os.path.join(ROOT, 'assets', 'Rajdhani-Bold.ttf'), size)
base_font, base_lh = font, lh
for k, cap in caps.items():
    text, pos = (cap, 'bottom') if isinstance(cap, str) else (cap['text'], cap.get('pos', 'bottom'))
    # Optional per caption: 'size' (px; a long two-line caption) and hard line breaks ('\n') where the line must break.
    csize = None if isinstance(cap, str) else cap.get('size')
    font = ImageFont.truetype(os.path.join(ROOT, 'assets', 'Rajdhani-Bold.ttf'), csize) if csize else base_font; lh = round(base_lh * csize / size) if csize else base_lh
    im = Image.new('RGBA', (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(im); lines = []
    for para in text.split('\n'):
        cur = ''
        for w in para.split():
            t = (cur + ' ' + w).strip()
            if d.textlength(t, font=font) > max(wrap_w, box_max - 64 if '\n' in text else 0) and cur: lines.append(cur); cur = w
            else: cur = t
        lines.append(cur)
    h = lh * len(lines) + 2 * pad; y0 = top if pos == 'top' else upper if pos == 'upper' else bottom - h
    bw = min(box_max, max(d.textlength(l, font=font) for l in lines) + 64); x0 = (W - bw) / 2
    d.rounded_rectangle((x0, y0, x0 + bw, y0 + h), radius=18, fill=(11, 18, 32, 200))
    for i, l in enumerate(lines):
        tw = d.textlength(l, font=font); d.text(((W - tw) / 2, y0 + pad + i * lh), l, font=font, fill=(255, 255, 255, 255))
    im.save(os.path.join(VID, f'cap_{args.style}_{k.replace(".", "_")}.png'))
print('captions ok', len(caps), args.style)
