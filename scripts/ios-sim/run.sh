#!/usr/bin/env bash
# =============================================================================
# iOS Simulator check (manual CI, .github/workflows/ios-simulator.yml).
#
# On a macOS runner: boots an iPhone simulator in Finnish, trusts a throwaway
# HTTPS certificate for localhost, records a video, creates a throwaway
# STAGING account, runs scripts/ios-sim/route.py (real Mobile Safari through
# Appium XCUITest) and deletes the account again - always, also on failure.
#
# Expects: the app built and served by `next start` on $UPSTREAM_PORT, appium
# + the xcuitest driver installed, a Python venv with Appium-Python-Client in
# $VENV. Env: DEVICE_NAME, IOS_MAJOR, OUT.
# =============================================================================
set -uo pipefail

DEVICE_NAME=${DEVICE_NAME:-"iPhone 16"}
IOS_MAJOR=${IOS_MAJOR:-26}
OUT=${OUT:-ios-sim-out}
UPSTREAM_PORT=${UPSTREAM_PORT:-3100}
HTTPS_PORT=${HTTPS_PORT:-3000}
VENV=${VENV:-/tmp/ios-sim-venv}
mkdir -p "$OUT/shots"
HERE=$(cd "$(dirname "$0")" && pwd)

# --- the simulator -----------------------------------------------------------
UDID=$(xcrun simctl list devices available -j | python3 -c '
import json, sys
name, major = sys.argv[1], sys.argv[2]
d = json.load(sys.stdin)["devices"]
c = [(rt, x) for rt, xs in d.items() if f"iOS-{major}-" in rt for x in xs if x["name"] == name]
def ver(rt): return [int(p) for p in rt.split("iOS-")[1].split("-")]
c.sort(key=lambda p: ver(p[0]))
print(c[-1][1]["udid"] if c else "")' "$DEVICE_NAME" "$IOS_MAJOR")
if [ -z "$UDID" ]; then
  echo "No '$DEVICE_NAME' on iOS $IOS_MAJOR - creating one"
  RT=$(xcrun simctl list runtimes -j | python3 -c '
import json, sys
m = sys.argv[1]
r = [x for x in json.load(sys.stdin)["runtimes"] if x["isAvailable"] and x["identifier"].split("iOS-")[-1].split("-")[0] == m]
print(r[-1]["identifier"] if r else "")' "$IOS_MAJOR")
  UDID=$(xcrun simctl create "ios-sim $DEVICE_NAME" "$DEVICE_NAME" "$RT")
fi
echo "Device: $DEVICE_NAME iOS $IOS_MAJOR ($UDID)"
xcrun simctl list devices | grep "$UDID" | tee "$OUT/device.txt"

xcrun simctl boot "$UDID" 2>/dev/null; xcrun simctl bootstatus "$UDID" -b >/dev/null
# Finnish language and region (needs a reboot of the simulator to apply).
xcrun simctl spawn "$UDID" defaults write "Apple Global Domain" AppleLanguages -array fi en
xcrun simctl spawn "$UDID" defaults write "Apple Global Domain" AppleLocale -string fi_FI
xcrun simctl shutdown "$UDID"; xcrun simctl boot "$UDID"; xcrun simctl bootstatus "$UDID" -b >/dev/null
# A clean, realistic status bar.
xcrun simctl status_bar "$UDID" override --time "9:41" --batteryState charged --batteryLevel 100 --cellularBars 4 --wifiBars 3 || true

# --- HTTPS for localhost (see https-proxy.mjs) -----------------------------
CERTS=$(mktemp -d)
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=ios-sim test CA" \
  -keyout "$CERTS/ca.key" -out "$CERTS/ca.pem" \
  -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign" 2>/dev/null
openssl req -newkey rsa:2048 -nodes -subj "/CN=localhost" -keyout "$CERTS/key.pem" -out "$CERTS/csr.pem" 2>/dev/null
printf "subjectAltName=DNS:localhost,IP:127.0.0.1\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n" > "$CERTS/ext.cnf"
openssl x509 -req -in "$CERTS/csr.pem" -CA "$CERTS/ca.pem" -CAkey "$CERTS/ca.key" -CAcreateserial -days 2 \
  -extfile "$CERTS/ext.cnf" -out "$CERTS/cert.pem" 2>/dev/null
xcrun simctl keychain "$UDID" add-root-cert "$CERTS/ca.pem"
node "$HERE/https-proxy.mjs" "$CERTS/cert.pem" "$CERTS/key.pem" "$HTTPS_PORT" "$UPSTREAM_PORT" > "$OUT/https-proxy.log" 2>&1 &
PROXY_PID=$!
sleep 1
curl -sk -o /dev/null -w "proxy check: HTTP %{http_code}\n" "https://localhost:$HTTPS_PORT/"

# --- WebDriverAgent (built here, with its log, instead of inside Appium) -----
WDA_DIR=$(dirname "$(find "$HOME/.appium" -name WebDriverAgent.xcodeproj -maxdepth 6 | head -1)")
WDA_DD=/tmp/ios-sim-wda
if [ ! -d "$WDA_DD/Build/Products" ]; then
  echo "Building WebDriverAgent ($WDA_DIR)"
  ( cd "$WDA_DIR" && xcodebuild build-for-testing -project WebDriverAgent.xcodeproj -scheme WebDriverAgentRunner \
      -destination "id=$UDID" -derivedDataPath "$WDA_DD" CODE_SIGNING_ALLOWED=NO ) > "$OUT/wda-build.log" 2>&1
  echo "WDA build exit $? ($(tail -1 "$OUT/wda-build.log"))"
fi
export WDA_DD

# --- Appium ------------------------------------------------------------------
appium --port 4723 --log-level info --log-timestamp > "$OUT/appium.log" 2>&1 &
APPIUM_PID=$!
for _ in $(seq 1 60); do curl -s localhost:4723/status >/dev/null && break; sleep 1; done

# --- video -------------------------------------------------------------------
xcrun simctl io "$UDID" recordVideo --codec h264 --force "$OUT/video.mp4" > "$OUT/video.log" 2>&1 &
VIDEO_PID=$!

# --- throwaway staging account ---------------------------------------------
SLUG=$(echo "$DEVICE_NAME" | tr 'A-Z' 'a-z' | tr -c 'a-z0-9' '-' | sed 's/-*$//; s/--*/-/g')
EMAIL="ios-sim-${GITHUB_RUN_ID:-local}-${SLUG}-$(date +%s)@example.com"
PASSWORD="Sim-$(openssl rand -hex 8)-Aa1!"
cleanup() {
  echo "Deleting the throwaway account"
  bash "$HERE/staging-account.sh" delete "$EMAIL" "$PASSWORD" | tee "$OUT/account-delete.txt"
  kill -INT "$VIDEO_PID" 2>/dev/null; sleep 3
  kill "$APPIUM_PID" "$PROXY_PID" 2>/dev/null
  xcrun simctl spawn "$UDID" log show --last 30m --predicate 'process == "MobileSafari" OR process CONTAINS "WebKit" OR process == "webapp"' --style compact > "$OUT/simulator-webkit.log" 2>/dev/null || true
}
trap cleanup EXIT
bash "$HERE/staging-account.sh" create "$EMAIL" "$PASSWORD" > "$OUT/account.txt" || { echo "account creation failed"; exit 1; }
echo "Throwaway account: $EMAIL"

UDID="$UDID" OUT="$OUT" BASE_URL="https://localhost:$HTTPS_PORT" EMAIL="$EMAIL" PASSWORD="$PASSWORD" \
  DEVICE_NAME="$DEVICE_NAME iOS $(xcrun simctl list devices -j | python3 -c "import json,sys; d=json.load(sys.stdin)['devices']; print(next(rt.split('iOS-')[1].replace('-','.') for rt,xs in d.items() for x in xs if x['udid']=='$UDID'))")" \
  "$VENV/bin/python" "$HERE/route.py" 2>&1 | tee "$OUT/route.log"
exit "${PIPESTATUS[0]}"
