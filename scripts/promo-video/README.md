# Promo video pipeline

Records the real app in headless Chromium at phone size, drives it with a visible cursor, and renders captioned, phone-framed vertical video (1080x1920, MP4, no sound). The hero video was built with this; any future clip is a new scene script on the same rails.

Rendered video, raw recordings and generated frames live in `out/` and are never committed (see `.gitignore`). Keep finished MP4s wherever you keep marketing assets - not in git.

## Run it

    npm run dev                      # in the repo root, in another terminal (the app must answer on :3000)
    cd scripts/promo-video
    npm install                      # once: ffmpeg-static (Playwright comes from the repo root)
    bash run.sh                      # demo data -> frames -> record -> captions -> encode

Output: `out/hero/matchops-hero-phone.mp4` plus one clip per caption in `out/hero/clips-phone/`. Each video has its own folder under `out/` named after its scene file; the shared intro, end card, phone frame and demo data sit in `out/` itself. `VIDEO=basic bash run.sh` renders the basic-usage video the same way. `STYLE=plain bash run.sh` renders without the phone frame. `bash run.sh timer` re-records only that recording; then `node render/encode.mjs --style phone --out out/hero` re-cuts everything. The hero and basic recordings chain: `front` ends by saving the app's state to `out/<video>/state-front.json` and `timer` / `finish` start from it, so after re-recording `front` re-record the other two as well. If port 3000 is taken, `BASE_URL=http://localhost:3001` points the recorder elsewhere (run.sh's dev-server check still looks at :3000; run the steps by hand then).

## English versions

`VLANG=en VIDEO=hero bash run.sh` (and `VIDEO=basic`) records the same scenes with the app in English (the language setting, the `matchops_language` key and an en-GB browser), English captions (`CAPTIONS_EN` in each scene file), the English intro (`Plan, rotate, record.`, the site's product line) and the English Google Play badge. Everything lands in `out/<video>/en/` with `-en` in the file names (`matchops-hero-phone-en-music.mp4`, `matchops-hero-16x9-en-music.mp4`), so the Finnish renders stay untouched. UI labels the scenes click or wait for live in `lib/ui.mjs`, one set per language, copied from `public/locales/<lang>/common.json`.

## The videos

| Scene file | What it shows |
|------------|---------------|
| `scenes/hero.mjs` | Match day with a plan, full layout: Home's next-match card, the tournament day in Ottelusuunnittelu (three games, a tap-a-position-tap-the-bench swap, Tasapaino), the card's Näytä suunnitelma / Jaa, Merkitse poissaolijat and the plan re-made without the absent player, the match on the plan's lineup, the clock with the next planned change (green up / red down) turning due, Maali meille with Kuka teki / Kuka syötti, full time, Viimeistele ottelu, Pöytäkirja, Otteluraportti and its share sheet. About 145 s. |
| `scenes/start.mjs` | "Aloitus alle minuutissa": create the account, name the team, add eleven players, land on Home. Cloud mode against staging with a throwaway synthetic account (delete them afterwards: `delete from auth.users where email = 'mepa.valmentaja@example.com'` on STAGING only). About 50 s. |
| `scenes/create.mjs` | "Luo ottelu": from the empty Home to the front-page card with the departure time. Team pick fills roster and season, the venue is created from a name and a map address (real place: Ukonniemi, Imatra), the starting point is set from the card's own prompt. Local mode, `freshState` seed (the demo club with no matches). About 90 s. |
| `scenes/advanced.mjs` | "Ottelun asetukset tarkemmin": repeat last game, season with its official league and a tournament with its series, age group and sport, prefill from a plan, periods and length with the friendly toggle, pitch number and a coach. Ends on the filled form, never creates. `advancedState` seed (the club plus one coach and one tournament; personnel is a map keyed by id). About 75 s. |
| `scenes/basic.mjs` | The same day without a plan, full layout: Home, the stacked match view (score row and player bar above the pitch, five-button control bar below), a formation, select-and-place (tap Leevi in the bar, tap the striker's spot; Eino to the free bench spot), the clock, Maali meille with scorer and assister, the 5-minute sub interval running out and Vaihto tehty (it restarts the sub timer), full time, Viimeistele ottelu, goal log, Pöytäkirja, positions, Otteluraportti and its share sheet. About 115 s. |
| `scenes/treenit.mjs` | "Treenit" v2 (r38, script `~/matchops-design/video-treenit/script-v2.md`; 17 feature captions, ≈2:41 rendered): the Treenit tab's next-practice hero and calendar, planning from the weekly slot, the starter library (cards, the list toggle) and adding Rondo 5v2, the 60-min timeline (the rest of the plan seeded by `withSessionBlocks`, the warm-up from the picker dragged first, 60 / 60), a long press and Rasteiksi (3 × 10 min), drawing an own drill (the 15 Dec take is reused; `draw` records only when named), sharing, the run with Tauko / Jatka, the rasti set (cue, Aloita kierros, VAIHTO!), the summary's active time (≈87 %), Muokkaa mittausta, the note, and the plan-free clock. Recordings `home`, `library`, `session`, `draw`, `share`, `run`, `clock`; `SHOTS=1` writes stills at the key steps; `library` and `session` dump their state (`state-library.json`, `state-session.json`) for the next ones. Local mode, fixed clock (Monday 14.12. 15:00). |
| `scenes/piirra.mjs` | "Piirrä harjoite" (Draw a drill, vertical + 16:9): the drill picture editor in eight chapters, each on its own seeded own drill (`withDrills`): the pitch (start card, the eighth's piece, Ruutu and its size), players, equipment, areas, arrows, precision (guides, lasso + even gaps, lock), phases and play, text / undo / save and share. |

Python needs Pillow (`pip install pillow`).

**Training videos and the dev server.** Run the dev server for the treenit/piirra scenes with `npx next dev --webpack` (Turbopack does not start from a worktree whose `node_modules` is a symlink), and set `PROMO_OUT=/some/dir/outside/the/repo` for every step (recorder, `captions.py`, `frame-assets.py`, and pass `--out`/`--assets` under it to `encode.mjs` / `cut.mjs`): the dev server watches the repo, so video files written into `scripts/promo-video/out/` during a take make it rebuild and reload the page mid-scene. On the Treenit branch local mode writes the legacy IndexedDB `MatchOpsLocal`, so the scenes `dump(file, 'MatchOpsLocal')`.

**Recorder options used by the training scenes**: `local` (localStorage keys), `now` (pins the page clock; `h.fastForward(ms)` moves it under a short dip, `{ dip: false }` without one; **show time passing instead of dipping** (owner r38: dips read as flicker): `h.ffBadge(true, '+8 min')` puts a "⏩ +N min" pill over the live screen while the scene steps the clock in ~30 small `fastForward(…, { dip: false })` jumps, so the counters visibly race - see `skipTo` in `scenes/treenit.mjs`, which also runs taps at app times on the way), `toasts` (keep toasts visible), `fast` (quicker cursor). Helpers: `press` (long press), `boardPoint` (drill diagram units to screen, turned boards included), `scrollRow`, `showShared(ms, index, { keep })` (shows file `index` the app shared; `keep` leaves it up so the next one crossfades over it; through the stubbed `navigator.share`, drawn on a canvas because the app's CSP blocks blob images), `veil` / `veiled` (navigate under the navy veil). `drag` takes `holdEnd`, `path` (waypoints) and `lead`.

**Render options**: `frame-assets.py --subline "Nyt myös treenit" --intro-name intro-treenit`; `captions.py --style wide` (16:9: phone on the left, caption large on the right; no longer used for the training videos) and the caption position `upper` (just under the drill editor's top bar; every Piirrä caption uses it, a bottom band would cover the editor's tool row); `encode.mjs --style wide --no-clips --intro-name <name> --edit edit.json` (`edit.json` per caption id: `speed`, `in`, `out`, `drop`; trims the joined video only); `render/cut.mjs` builds a short vertical cut from picked, trimmed (and optionally sped-up) clips with its own captions (usage in its header). **16:9 of the training videos = the vertical render centred on navy**, no side caption panel: `encode.mjs --style phone --wide --wide-name wide` writes `matchops-<video>-phone[-en].mp4` and `matchops-<video>-wide[-en].mp4` (scale to 1080 high, pad to 1920 on navy); for an already rendered phone file run the same `scale=-2:1080,pad=1920:1080:(ow-iw)/2:0:color=0x0b1220` on it. `--wide-size 1280x720` sets the wide copy's size (the channel's wide uploads are 1280 × 720). An edit-list entry may be a list of parts (`[{ "out": 6 }, { "in": 6, "speed": 2.5 }]`: a moment held at 1x, the rest faster), and a caption may carry `size` (px) and hard line breaks (`\n`) for a long two-line caption. The edit lists and picks used for the training videos are `scenes/treenit.edit.json`, `scenes/piirra.edit.json` and `scenes/treenit-short.picks.json`.

**Feature captions (the training videos).** One caption per feature group, not one per step: the scene files caption only each group's first id, and `encode.mjs` / `cut.mjs` run with `--caption-hold 3`, so the caption fades in where the group starts, stays 3 s, fades out (0.25 s fades) and the rest of the group plays clean. Video 1 has 9 captions, the cut 4, video 2 one per chapter (8). The cut's captions are the `fi` / `en` fields in its picks file (a pick without them plays clean); write them to `captions.json` in the cut's out folder (`{ "a": "...", "c": { "text": "...", "pos": "upper" } }`, `pos` from the pick) before `captions.py --style phone`. The texts are the owner-approved set in `~/matchops-design/video-treenit/captions-feature.json`.

## Music

`MUSIC=path/to/track.mp3 bash run.sh` (or `node render/encode.mjs --style phone --music track.mp3`) writes a second copy of the joined video next to the silent one, `out/<video>/matchops-<video>-phone-music.mp4` (e.g. `out/hero/matchops-hero-phone-music.mp4`; `-en` before `-music` for `VLANG=en`), with the track looped under the video: 2 s crossfade between repeats, fade in over the intro, fade out over the end card, levelled to -18 LUFS (`--music-lufs` to taste). The silent hero and the clips are unchanged; Instagram and TikTok get the silent one and a sound added in the app. Add `--wide` to the encode step (`WIDE=1 bash run.sh`) for a 16:9 copy (`matchops-<video>-16x9-music.mp4`, the phone canvas at full height on navy) for YouTube.

Only a licensed track goes into a published render. A stock-site preview is for judging the fit privately, never for upload. The track itself stays out of git (it is in `out/music/`, and in the marketing assets folder); its licence certificate and a note of the source live in `assets/licences/`. The hero and basic videos use "Warm Hip Hop Beat" by CoffeeMusic, Envato Elements item BLFRU7R, licence code HK2RXGA9YT: YouTube raises a Content ID claim on it (claimant Epic Elite), cleared by disputing with that certificate.

## The pieces

| File | Does |
|------|------|
| `demo/make-demo.mjs` | The fictional club (Metsäkylän Pallo / MePa, 14 invented players, six played matches, the fixture at a pinned venue, a three-game tournament-day plan with every position's stints). Dates are relative to the run day (the fixture is tomorrow; `DEMO_DATE=YYYY-MM-DD` pins it), so Home always has a next match. Full layout, setup wizard marked done. Writes `out/demo-backup.json` - also restorable in the app (Settings > Data) for hand-held shots. |
| `lib/seeds.mjs` | App states built from that backup: `loadStates` gives each video's first recording (`heroFront` with the plan link, `basicFront` with an empty pitch); `fromDump` builds the later ones from the saved state (`clock(at)` a stopped first-half clock, `fullTime(at, events)` the second half about to end, with positions and the coach's report). |
| `lib/recorder.mjs` | The scene harness: seeding, cursor, taps, dropdown drawing, scroll helpers, timing marks. Read its header comment before changing anything. |
| `scenes/hero.mjs`, `scenes/basic.mjs` | Each video's captions and its three recordings (`front`, `timer`, `finish`). Copy one for a new video. |
| `render/frame-assets.py` | Intro card (icon, wordmark, tagline), end card (official Google Play badge), phone frame layers. |
| `render/captions.py` | Caption band PNGs for each caption id, for the plain canvas or inside the phone screen. |
| `render/encode.mjs` | Cuts recordings into clips by the marks for stand-alone use, and builds the hero separately: each recording in one pass with its captions switched on by time (0.25 s fades) and a short dip to navy where recordings change, so nothing flickers at a caption change. |

## The locked look

- **Canvas** 1080x1920, ground `#0b1220` (the app's navy). Phone screen recorded at 2x (780x1688).
- **Phone frame** like the marketing site's `.phone-frame`: 14 px graphite bezel (gradient `#3a3a3a` to `#1a1a1a`), 52 px screen corner radius, camera dot, soft drop shadow and a faint amber glow. Geometry in `out/phone-geom.json`.
- **Captions**: Rajdhani Bold 48 px (52 px plain), white on a `#0b1220` band at 78% opacity, corner radius 18, band hugs the text (max 764 px inside the phone), bottom edge 230 px above the screen's bottom. One caption per clip, burned in. Sentences, Finnish, no trailing period on the short ones.
- **Cursor**: 30 px white ring; glides 0.65 s (1.8 s for a deliberate long move), rests 0.85 s on the target, then a 52 px ripple. A quick loop around an element introduces it (`orbit`).
- **Pace**: hold 2.5-3.5 s on anything the viewer must read, 6 s on a full text screen (Ottelukooste). Intro 3.2 s with a 0.7 s fade into scene 1; end card 3 s.
- **Intro line** `Suunnittele, peluuta, kirjaa.` (English: `Plan, rotate, record.`); end card = wordmark + the Google Play badge in the video's language.
- **Content rules**: fictional data only; the owner's own 8v8 2-1-2-1-1 formation; playing time shown as a distribution across games, never as a promise of equal minutes (no fairness wording in captions).

## Writing a new scene

1. Pick or add a seed state in `lib/seeds.mjs` (everything is a full IndexedDB payload; positions, events, clock, `isPlayed` are all just fields on the game).
2. In a scene file, call `rec.scene(name, state, { inMatch, startCur }, async (h) => { ... })`. Use `h.tap(locator)`, `h.tapAt(x, y)` for canvas targets such as a pitch position, `h.glide`, `h.orbit`, `h.pickFromSelect('#scorerSelect', playerId)`, `h.scrollToHeading('Ottelutapahtumat')`, `h.scrollToId('positions-editor')`, `h.scrollPanelTop(sel)`, `h.hold(ms)`, and `h.mark(id)` where each captioned clip starts. Re-run `h.arm()` after any screen change.
3. Put the caption for each id in the CAPTIONS map; an id without a caption becomes an uncaptioned transition clip. A caption may be `{ text, pos: 'top' }` to sit over the modal header instead of the bottom third; use it whenever the cursor works in the lower half (forms), so the band never hides the action.
4. One recording per continuous clock: never let a clip boundary reset the timer (it reads as pause/play).

## Gotchas already paid for

- Scene marks are measured from context creation, and the encoder rescales them per file; do not "fix" timing by adding offsets.
- The planned-sub ghost rings on the pitch used to stall the screencast; on the current build the hero films the match view with its planned subs without trouble, but check the frames if a field shot stutters.
- The planner's header collapses on scroll; scroll the panel to its top (`scrollPanelTop`) before reaching for a tab.
- Native `<select>` popups are OS windows: use `pickFromSelect`, which draws the list from the select's own options.
- Placing a player from the bar is tap-then-tap, not a drag: a mousedown on the bar disc selects it, the next mousedown on the pitch places it.
- A scene with `cloud: true` seeds nothing and boots to the sign-up form; `npm run dev` points at staging, which auto-confirms accounts. Never point it at prod. `h.type(locator, text)` types at a human pace.
- Swapping two pitch discs is a touch-only gesture (tap one, tap the other); the mouse path drags. Use `h.touchTap(x, y)`, which fires synthetic touch events, so the film shows what a phone does.
- Modals have no X on phones (the back gesture closes them); the recorder unhides the header close button of every dialog ("Sulje", and "Valmis" on settings) and buffers history so a back-pop stays in the app.
- Modal headers collapse on scroll a few pixels at a time; the cursor's scroll-into-view jitter made "Toista edellinen peli" flutter on film. The recorder pins that region open.
- The address fields search a live geocoder (Photon): allow up to 15 s for the list and use real places; invented street names return other towns. Selecting a team prefills the home ground into the venue name, so clear it before typing a new one.
- The app refuses a second tab (Web Locks); the recorder grants the lock in the init script.
- On phones the modal X is hidden and the centred title lies over it; the recorder unhides the X and lifts it above the title, or the tap lands on the title.
- Toasts are hidden for the film (the goal's undo toast covers the score row). The setup wizard, marketing consent and policy re-consent only exist in cloud mode, so local recordings never meet them.
- "Back in the match" after a reload is a sessionStorage flag; `inMatch: true` sets it, and an in-progress game on Home opens straight into the match view.
- Watch every recording before encoding: `out/<video>/shot-*.png` (the `shot(name)` helper) or frames pulled from the raw webm with ffmpeg at each mark.
- The encoder writes the joined video at crf 21 (slow preset); a music phone video stays under 25 MB. The launch flag alone leaves devicePixelRatio at 1 and the pitch canvas renders at half resolution; the recorder reports the real ratio from its init script (a context `deviceScaleFactor` instead makes the screencast capture at CSS size, padded grey).
