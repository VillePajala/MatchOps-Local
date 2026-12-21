#!/usr/bin/env bash
# The match-side videos v2 (ottelupaiva, aloitus, the short), FI + EN, phone + 1280x720 wide, silent.
# Usage: [VIDEOS="ottelupaiva aloitus short"] [LANGS="fi en"] bash render/match-videos.sh   (after the recordings)
set -e
cd "$(dirname "$0")/.."
export PROMO_OUT="${PROMO_OUT:?set PROMO_OUT (outside the repo)}"; W=$PROMO_OUT/out; E=$(pwd)/scenes
python3 render/frame-assets.py >/dev/null; python3 render/frame-assets.py --lang en --tagline "Plan, rotate, record." >/dev/null
for l in ${LANGS:-fi en}; do S=$([ $l = fi ] && echo "" || echo "/$l")
  for v in ${VIDEOS:-ottelupaiva aloitus short}; do
    if [ $v = short ]; then
      D=$W/ottelupaiva-short$S; mkdir -p $D
      node -e 'const p=require(process.argv[1]); const l=process.argv[2]; const o={}; for (const k of p) if (k[l]) o[k.key]=k.pos?{text:k[l],pos:k.pos}:k[l]; require("fs").writeFileSync(process.argv[3], JSON.stringify(o,null,1));' $E/ottelupaiva-short.picks.json $l $D/captions.json
      python3 render/captions.py --style phone --out $D >/dev/null
      node render/cut.mjs --src $W/ottelupaiva$S --out $D --assets $W --picks $E/ottelupaiva-short.picks.json --lang $l --name ottelupaiva-short --caption-hold 3 | tail -1
    else
      python3 render/captions.py --style phone --out $W/$v$S >/dev/null
      node render/encode.mjs --style phone --out $W/$v$S --assets $W --name $v --lang $l --no-clips --caption-hold 3 --edit $E/$v.edit.json --wide --wide-name wide --wide-size 1280x720 | tail -2
    fi
  done
done
