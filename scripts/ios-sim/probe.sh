#!/usr/bin/env bash
# Temporary probe: which automation path works on the hosted macOS runner.
set -x
OUT=${OUT:-ios-sim-out}; mkdir -p "$OUT"
ls -d /Applications/Xcode* 
XC=$(ls -d /Applications/Xcode_26*.app 2>/dev/null | sort -V | tail -1)
[ -n "$XC" ] && sudo xcode-select -s "$XC"
xcodebuild -version
UDID=$(xcrun simctl list devices available -j | python3 -c '
import json,sys
d=json.load(sys.stdin)["devices"]
c=[(rt,x) for rt,xs in d.items() if "iOS-26" in rt for x in xs if x["name"]=="iPhone 16"]
c.sort(key=lambda p:p[0]); print(c[-1][1]["udid"])')
echo "UDID=$UDID"
xcrun simctl boot "$UDID"; xcrun simctl bootstatus "$UDID" -b
xcrun simctl spawn "$UDID" defaults write "Apple Global Domain" AppleLanguages -array fi
xcrun simctl spawn "$UDID" defaults write "Apple Global Domain" AppleLocale -string fi_FI
xcrun simctl shutdown "$UDID"; xcrun simctl boot "$UDID"; xcrun simctl bootstatus "$UDID" -b
# safaridriver with Safari pre-launched
sudo safaridriver --enable
xcrun simctl launch "$UDID" com.apple.mobilesafari; sleep 5
safaridriver -p 4444 > "$OUT/safaridriver.log" 2>&1 &
sleep 3
curl -s -m 120 -X POST localhost:4444/session -H 'Content-Type: application/json' -d "{\"capabilities\":{\"alwaysMatch\":{\"platformName\":\"iOS\",\"browserName\":\"Safari\",\"safari:useSimulator\":true,\"safari:deviceUDID\":\"$UDID\"}}}" | tee "$OUT/sd-session.json"
SID=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["value"].get("sessionId",""))' "$OUT/sd-session.json")
[ -n "$SID" ] && curl -s -X DELETE localhost:4444/session/$SID
pkill safaridriver
xcrun simctl terminate "$UDID" com.apple.mobilesafari
# Appium path
npm i -g appium@latest > /dev/null 2>&1; appium driver install xcuitest 2>&1 | tail -3
appium --port 4723 --log-level info > "$OUT/appium.log" 2>&1 &
python3 -m venv /tmp/venv && /tmp/venv/bin/pip install --quiet Appium-Python-Client 2>&1 | tail -1
sleep 5
cat > /tmp/ap.py <<'PY'
import sys, time, json
from appium import webdriver
from appium.options.ios import XCUITestOptions
o = XCUITestOptions(); o.udid = sys.argv[1]
o.set_capability('browserName', 'Safari')
o.set_capability('appium:wdaLaunchTimeout', 600000); o.set_capability('appium:newCommandTimeout', 600)
o.set_capability('appium:nativeWebTap', True); o.set_capability('appium:safariInitialUrl', 'https://example.com')
t=time.time(); d = webdriver.Remote('http://127.0.0.1:4723', options=o); print('session in', time.time()-t, flush=True)
d.get('https://example.com'); time.sleep(2)
print('contexts', d.contexts, flush=True)
print('ua', d.execute_script('return [navigator.userAgent, innerWidth, innerHeight, devicePixelRatio, navigator.language]'))
d.switch_to.context('NATIVE_APP')
open(sys.argv[2]+'/safari-source.xml','w').write(d.page_source)
print('window', d.get_window_size())
for e in d.find_elements('class name', 'XCUIElementTypeWebView'): print('webview rect', e.rect)
for e in d.find_elements('class name', 'XCUIElementTypeButton'): print('btn', e.get_attribute('name'), e.get_attribute('label'), e.rect)
d.quit()
PY
/tmp/venv/bin/python /tmp/ap.py "$UDID" "$OUT"
xcrun simctl io "$UDID" screenshot "$OUT/02-appium.png"
exit 0
