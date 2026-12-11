#!/usr/bin/env bash
# Temporary probe: which automation path works on the hosted macOS runner.
set -x
OUT=${OUT:-ios-sim-out}; mkdir -p "$OUT"
xcodebuild -version
xcrun simctl list runtimes
xcrun simctl list devices available | head -60
UDID=$(xcrun simctl list devices available -j | python3 -c '
import json,sys
d=json.load(sys.stdin)["devices"]
c=[(rt,x) for rt,xs in d.items() if "iOS" in rt for x in xs if x["name"]=="iPhone 16"]
c.sort(key=lambda p:p[0]); print(c[-1][1]["udid"])')
echo "UDID=$UDID"
xcrun simctl boot "$UDID"; xcrun simctl bootstatus "$UDID" -b
for dom in com.apple.mobilesafari com.apple.WebUI com.apple.Safari; do
  xcrun simctl spawn "$UDID" defaults write $dom RemoteAutomationEnabled -bool YES
  xcrun simctl spawn "$UDID" defaults write $dom WebKitRemoteAutomationEnabled -bool YES
done
xcrun simctl spawn "$UDID" defaults write "Apple Global Domain" AppleLanguages -array fi
xcrun simctl spawn "$UDID" defaults write "Apple Global Domain" AppleLocale -string fi_FI
xcrun simctl shutdown "$UDID"; xcrun simctl boot "$UDID"; xcrun simctl bootstatus "$UDID" -b
xcrun simctl io "$UDID" screenshot "$OUT/00-booted.png"
sudo safaridriver --enable
safaridriver -p 4444 > "$OUT/safaridriver.log" 2>&1 &
sleep 3
curl -s -X POST localhost:4444/session -H 'Content-Type: application/json' -d "{\"capabilities\":{\"alwaysMatch\":{\"platformName\":\"iOS\",\"browserName\":\"Safari\",\"safari:useSimulator\":true,\"safari:deviceUDID\":\"$UDID\"}}}" | tee "$OUT/sd-session.json"
SID=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["value"].get("sessionId",""))' "$OUT/sd-session.json")
if [ -n "$SID" ]; then
  curl -s -X POST localhost:4444/session/$SID/url -H 'Content-Type: application/json' -d '{"url":"https://example.com"}'
  sleep 3
  curl -s -X POST localhost:4444/session/$SID/execute/sync -H 'Content-Type: application/json' -d '{"script":"return [navigator.userAgent, innerWidth, innerHeight, navigator.language]","args":[]}'
  xcrun simctl io "$UDID" screenshot "$OUT/01-safaridriver.png"
  curl -s -X DELETE localhost:4444/session/$SID
fi
# Appium path
npm i -g appium@latest > /dev/null 2>&1; appium driver install xcuitest 2>&1 | tail -3
appium --port 4723 > "$OUT/appium.log" 2>&1 &
sleep 8
python3 -m pip install --quiet Appium-Python-Client 2>&1 | tail -1
cat > /tmp/ap.py <<'PY'
import sys, time
from appium import webdriver
from appium.options.ios import XCUITestOptions
o = XCUITestOptions(); o.udid = sys.argv[1]; o.bundle_id = 'com.apple.mobilesafari'
o.set_capability('appium:wdaLaunchTimeout', 300000); o.set_capability('appium:newCommandTimeout', 600)
t=time.time(); d = webdriver.Remote('http://127.0.0.1:4723', options=o); print('session in', time.time()-t)
open(sys.argv[2]+'/safari-source.xml','w').write(d.page_source)
d.quit()
PY
python3 /tmp/ap.py "$UDID" "$OUT"
xcrun simctl io "$UDID" screenshot "$OUT/02-appium.png"
exit 0
