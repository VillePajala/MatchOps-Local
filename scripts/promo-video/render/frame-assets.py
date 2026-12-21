"""Static frames: intro card, end card with the Google Play badge, and the phone frame layers.
Usage: python3 render/frame-assets.py [--tagline "..."] [--subline "..."] [--intro-name intro] [--lang fi|en]
--subline adds a smaller second line under the tagline (Treenit: "Nyt myös treenit"); --intro-name writes the intro as
<name>.png / <name>-en.png, so a video with its own intro line leaves the shared intro.png alone."""
import argparse, json, os
from PIL import Image, ImageDraw, ImageFilter, ImageFont
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); OUT = os.path.join(os.environ.get('PROMO_OUT') or ROOT, 'out'); A = os.path.join(ROOT, 'assets')  # PROMO_OUT: render outside the repo (see README)
ap = argparse.ArgumentParser(); ap.add_argument('--tagline', default='Suunnittele, peluuta, kirjaa.'); ap.add_argument('--lang', default='fi'); ap.add_argument('--subline', default=''); ap.add_argument('--intro-name', default='intro'); ap.add_argument('--icon', default=os.path.join(ROOT, '..', '..', 'public', 'icons', 'icon-512x512.png'))
args = ap.parse_args(); os.makedirs(OUT, exist_ok=True)
SFX = '' if args.lang == 'fi' else '-' + args.lang  # intro/end cards per language: intro.png (fi), intro-en.png ...
W, H = 1080, 1920; NAVY = (11, 18, 32); AMBER = (251, 191, 36); INK2 = (199, 210, 254)
F = lambda s: ImageFont.truetype(os.path.join(A, 'Rajdhani-Bold.ttf'), s)
# intro: icon, wordmark, tagline
img = Image.new('RGB', (W, H), NAVY); d = ImageDraw.Draw(img)
logo = Image.open(args.icon).convert('RGBA').resize((300, 300)); img.paste(logo, ((W - 300) // 2, H // 2 - 420), logo)
w = d.textlength('MatchOps', font=F(150)); d.text(((W - w) / 2, H // 2 - 80), 'MatchOps', font=F(150), fill=AMBER)
w = d.textlength(args.tagline, font=F(60)); d.text(((W - w) / 2, H // 2 + 110), args.tagline, font=F(60), fill=INK2)
if args.subline: w = d.textlength(args.subline, font=F(72)); d.text(((W - w) / 2, H // 2 + 210), args.subline, font=F(72), fill=AMBER)
img.save(os.path.join(OUT, f'{args.intro_name}{SFX}.png'))
# end card: wordmark + official badge
img = Image.new('RGB', (W, H), NAVY); d = ImageDraw.Draw(img)
w = d.textlength('MatchOps', font=F(150)); d.text(((W - w) / 2, H / 2 - 190), 'MatchOps', font=F(150), fill=AMBER)
badge = Image.open(os.path.join(A, f'google-play-badge-{args.lang}.png')).convert('RGBA'); bw = 520; badge = badge.resize((bw, int(badge.height * bw / badge.width))); img.paste(badge, ((W - bw) // 2, H // 2 + 30), badge)
img.save(os.path.join(OUT, f'end{SFX}.png'))
# phone frame, like the marketing site's .phone-frame: thin graphite bezel, camera dot, soft shadow and amber glow.
BZ = 14; MY = 54; SH = H - 2 * (MY + BZ); SW = round(SH * 390 / 844); SX = (W - SW) // 2; SY = MY + BZ; RI = 52; RO = RI + BZ
under = Image.new('RGBA', (W, H), NAVY + (255,))
gl = Image.new('RGBA', (W, H), (0, 0, 0, 0)); gd = ImageDraw.Draw(gl); gd.rounded_rectangle((SX - BZ - 10, SY - BZ - 10, SX + SW + BZ + 10, SY + SH + BZ + 10), radius=RO + 10, fill=(245, 158, 11, 70)); gl = gl.filter(ImageFilter.GaussianBlur(40))
sh = Image.new('RGBA', (W, H), (0, 0, 0, 0)); sd = ImageDraw.Draw(sh); sd.rounded_rectangle((SX - BZ, SY - BZ + 26, SX + SW + BZ, SY + SH + BZ + 26), radius=RO, fill=(0, 0, 0, 170)); sh = sh.filter(ImageFilter.GaussianBlur(28))
under = Image.alpha_composite(Image.alpha_composite(under, gl), sh); under.convert('RGB').save(os.path.join(OUT, 'phone-under.png'))
grad = Image.new('RGBA', (W, H), (0, 0, 0, 0)); g = ImageDraw.Draw(grad)
for i in range(H): c = int(58 - 32 * i / H); g.line((0, i, W, i), fill=(c, c, c, 255))
ring = Image.new('L', (W, H), 0); rd = ImageDraw.Draw(ring); rd.rounded_rectangle((SX - BZ, SY - BZ, SX + SW + BZ, SY + SH + BZ), radius=RO, fill=255); rd.rounded_rectangle((SX, SY, SX + SW, SY + SH), radius=RI, fill=0)
over = Image.new('RGBA', (W, H), (0, 0, 0, 0)); over.paste(grad, (0, 0), ring); d = ImageDraw.Draw(over)
d.rounded_rectangle((SX - BZ, SY - BZ, SX + SW + BZ, SY + SH + BZ), radius=RO, outline=(255, 255, 255, 28), width=2)
d.ellipse((W // 2 - 6, SY - BZ + 4, W // 2 + 6, SY - BZ + 16), fill=(31, 41, 55, 255)); d.ellipse((W // 2 - 3, SY - BZ + 6, W // 2 + 3, SY - BZ + 12), fill=(70, 80, 95, 255))
over.save(os.path.join(OUT, 'phone-over.png'))
# The screen's rounded-corner mask: encode.mjs / cut.mjs clip the recording to it (a square corner shows past the bezel's curve).
mk = Image.new('L', (SW, SH), 0); ImageDraw.Draw(mk).rounded_rectangle((0, 0, SW - 1, SH - 1), radius=RI, fill=255); mk.save(os.path.join(OUT, 'phone-screen-mask.png'))
json.dump({'SW': SW, 'SH': SH, 'SX': SX, 'SY': SY}, open(os.path.join(OUT, 'phone-geom.json'), 'w'))
print('frame assets ok', SW, SH, SX, SY)
