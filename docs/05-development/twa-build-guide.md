# TWA Build Guide for Play Store

This guide explains how to build MatchOps-Local as a Trusted Web Activity (TWA) for Google Play Store distribution.

**Current Play build (2026-11-20):** version 1.0.9 (versionCode 20), `targetSdkVersion 36`, `minSdkVersion 24`, built with Bubblewrap CLI 1.27.0 (`androidbrowserhelper` 2.7.4). The Play build is a cloud-only TWA: users must sign in. The Bubblewrap project lives at `~/projects/Archive/matchops-twa` (`twa-manifest.json`, `app/build.gradle`, signed `.aab` files); the keystore path and alias are in its `twa-manifest.json` (`signingKey`). See [Step 5](#step-5-build-with-bubblewrap-cli-used-for-the-play-builds).

## Prerequisites

1. **Bubblewrap CLI 1.27.0** (`npm install -g @bubblewrap/cli@1.27.0`) - needed for `targetSdkVersion 36`
2. **JDK and Android SDK** as configured in `~/.bubblewrap/config.json` (currently the Bubblewrap-managed JDK in `~/.bubblewrap/jdk` and the SDK in `~/android-sdk`; Android Studio is not required)
3. **Android SDK build-tools 36.1.0**, installed with the SDK's own `sdkmanager` (see Step 5 - Bubblewrap's installer fails)
4. **Node.js** 18+
5. **Google Play Console** developer account ($25 one-time fee)

## Overview

A Trusted Web Activity (TWA) wraps a PWA in an Android app container. When the Digital Asset Links are verified, the app runs in full-screen mode without the browser address bar.

## Step 1: Generate Signing Key

```bash
# Generate a new keystore (only do this once - KEEP THIS SAFE!)
# MatchOps already has one: see signingKey in ~/projects/Archive/matchops-twa/twa-manifest.json
keytool -genkey -v -keystore matchops-release.keystore \
  -alias matchops-key \
  -keyalg RSA \
  -keysize 2048 \
  -validity 10000 \
  -storepass YOUR_STORE_PASSWORD \
  -keypass YOUR_KEY_PASSWORD \
  -dname "CN=MatchOps, OU=Development, O=MatchOps, L=Helsinki, ST=Uusimaa, C=FI"
```

⚠️ **IMPORTANT**:
- Store the keystore file securely
- Never commit it to git
- Back it up - you CANNOT update your app without it
- Add to `.gitignore`: `*.keystore`, `*.jks`

## Step 2: Get SHA256 Fingerprint

```bash
# Get the SHA256 fingerprint for assetlinks.json
keytool -list -v -keystore matchops-release.keystore -alias matchops-key \
  -storepass YOUR_STORE_PASSWORD | grep SHA256
```

Output will look like:
```
SHA256: AB:CD:EF:12:34:56:78:90:...
```

## Step 3: Update Asset Links

Update `public/.well-known/assetlinks.json` with your actual fingerprint. (The live file lists two SHA-256 fingerprints for `com.matchops.local`; keep every fingerprint that signs a build users install - with Play App Signing that includes Play's app signing key from Play Console > App integrity.)

```json
[
  {
    "relation": ["delegate_permission/common.handle_all_urls"],
    "target": {
      "namespace": "android_app",
      "package_name": "com.matchops.local",
      "sha256_cert_fingerprints": [
        "AB:CD:EF:12:34:56:78:90:AB:CD:EF:12:34:56:78:90:AB:CD:EF:12:34:56:78:90:AB:CD:EF:12:34:56:78:90"
      ]
    }
  }
]
```

## Step 4: Deploy and Verify

1. Deploy the app to production (Vercel)
2. Verify asset links are accessible:
   ```bash
   curl -I https://app.match-ops.com/.well-known/assetlinks.json
   ```
3. Use Google's verification tool:
   https://developers.google.com/digital-asset-links/tools/generator

## Step 5: Build with Bubblewrap CLI (used for the Play builds)

First-time setup only (the existing project already has this):

```bash
npx @bubblewrap/cli@1.27.0 init --manifest https://app.match-ops.com/manifest.json
# Package name: com.matchops.local, app name: MatchOps Local, existing keystore: yes
```

Release build in the existing project:

```bash
cd ~/projects/Archive/matchops-twa
# 1. Set the new appVersionName / appVersionCode in twa-manifest.json yourself
# 2. Regenerate the Android project WITHOUT Bubblewrap's own version bump
bubblewrap update --skipVersionUpgrade
# 2b. Re-apply the Chrome-first launcher (see "Open in Chrome" below) - `update` overwrites it
# 3. Build and sign - run in a real terminal (it prompts for the keystore and key passwords)
bubblewrap build
# 4. Check versionCode/versionName in app/build.gradle and twa-manifest.json match what you intended
```

### Build learnings (1.0.9, 2026-11-20)

- **Bubblewrap 1.27.0 is needed for `targetSdkVersion 36`**.
- **build-tools 36.1.0 must be installed by hand.** Bubblewrap's own installer fails; install it with the SDK's sdkmanager instead:
  ```bash
  ~/android-sdk/cmdline-tools/latest/bin/sdkmanager "build-tools;36.1.0"
  ```
- **`minSdkVersion 24` is required** by `androidbrowserhelper` 2.7.4 (pulled in by Bubblewrap 1.27); set it in `twa-manifest.json`.
- **Version codes drift.** `bubblewrap update` bumps `appVersionCode` unless you pass `--skipVersionUpgrade`, and `bubblewrap build` may bump it again. Always check the final versionCode before uploading - Play rejects a versionCode it has already received.
- **Use a real terminal for `bubblewrap build`.** It prompts for the keystore and key passwords, which needs an interactive terminal (not an agent's tool runner).
- **`bubblewrap update` changes `appVersionName` only via `appVersion`.** Set both `appVersion` and `appVersionName` in `twa-manifest.json`, or the old versionName stays in `app/build.gradle`.

### Open in Chrome (since 1.0.10, 2026-12-16)

A TWA opens in the phone's **default browser**. On Samsung phones that is often Samsung Internet, whose dark mode recolours the app (orange buttons → maroon, navy → black) and ignores `color-scheme: dark` and `only dark` (tested on a Galaxy). So the launcher prefers Chrome whenever it is installed and enabled, and falls back to the default browser otherwise. `bubblewrap update` regenerates both files, so re-apply this after every update:

- `app/src/main/AndroidManifest.xml`: a package query before `<application`, so Android 11+ lets the app see Chrome:
  ```xml
  <queries>
      <package android:name="com.android.chrome" />
  </queries>
  ```
- `app/src/main/java/com/matchops/local/LauncherActivity.java`: override `createTwaLauncher()` (androidbrowserhelper 2.7.1+):
  ```java
  private static final String CHROME_PACKAGE = "com.android.chrome";

  @Override
  protected TwaLauncher createTwaLauncher() {
      if (isChromeUsable()) {
          return new TwaLauncher(this, CHROME_PACKAGE,
                  SessionStore.makeSessionId(getTaskId()),
                  new SharedPreferencesTokenStore(this));
      }
      return super.createTwaLauncher();
  }

  private boolean isChromeUsable() {
      try {
          ApplicationInfo info = getPackageManager().getApplicationInfo(CHROME_PACKAGE, 0);
          return info.enabled;
      } catch (PackageManager.NameNotFoundException e) {
          return false;
      }
  }
  ```
  Imports: `android.content.pm.ApplicationInfo`, `android.content.pm.PackageManager`, and `SessionStore`, `SharedPreferencesTokenStore`, `TwaLauncher` from `com.google.androidbrowserhelper.trusted`.
- Check it compiles before the signed build: `./gradlew compileReleaseJavaWithJavac` (with `JAVA_HOME` and `ANDROID_HOME` from `~/.bubblewrap/config.json`).

## Alternative: PWABuilder (web UI)

Not used for the current builds (twa-manifest.json `generatorApp: bubblewrap-cli`); kept as a fallback:

1. Go to https://www.pwabuilder.com/
2. Enter your production URL: `https://app.match-ops.com`
3. Click "Build My PWA"
4. Select "Android" → "Generate Package"
5. Configure:
   - **App name**: MatchOps Local
   - **Package ID**: com.matchops.local (chosen when the app was local-only; a published package ID cannot change)
   - **Signing key**: Use the keystore generated in Step 1
6. Download the AAB (Android App Bundle)

## Splash Screen and Icon Values (must match the web app)

The app's own launch screen (`src/components/LoadingScreen.tsx`) continues the
OS splash: same colour, same badge, same place. The TWA has its OWN splash and
adaptive icon (baked into the AAB, not read from the live manifest), so set
these exactly when generating or regenerating the package. Bubblewrap reads the
first three from `manifest.json` on `init`; after that they live in
`twa-manifest.json` - check them there, and in PWABuilder's Android options.

| Setting | Value | Where (Bubblewrap `twa-manifest.json` / PWABuilder) |
|---|---|---|
| Splash background | `#0f172a` | `backgroundColor` / "Splash screen background color" |
| Splash icon | `https://app.match-ops.com/icons/icon-512x512.png` (transparent badge) | `iconUrl` / "Icon URL" |
| Adaptive (maskable) icon | `https://app.match-ops.com/icons/icon-maskable-512x512.png` - solid `#0f172a` fill, badge at 72% (the Android 12+ splash trims only its thin cream rim) | `maskableIconUrl` / "Maskable icon URL" |
| Adaptive icon background | `#0f172a` (the maskable icon already carries it) | - |
| Splash fade-out | `300` ms | `splashScreenFadeOutDuration` / "Splash fade out duration" |
| Status bar / theme colour | `#1e293b` (unchanged: the app's status-bar decision) | `themeColor` / "Status bar color" |
| Navigation bar colour | `#0f172a` | `navigationColor` / "Navigation bar color" |

Every one of these surfaces must be the SAME `#0f172a` - the manifest
`background_color`, the `--color-carbon` token and the maskable icon fill. A
maskable icon with a transparent or differently coloured fill shows up as a
navy square of the wrong shade around the badge on the Android 12+ splash.
**Icon source of truth.** Every icon and launch image is generated from two
vector masters by `node scripts/generate-splash-icons.mjs` - never edit the
PNGs by hand; change a master (or the canvas colour) and rerun the script:

- `public/logos/matchops-badge.svg` - the full badge ("Laurel Sprig": olive-gold
  `#9c8117` ring, cream `#fbf5e4` rim/keyline/lettering/laurel, navy `#0c2540`
  centre; arched MATCHOPS converted to outlines from Nunito Black, so no font is
  needed). Used for every icon from 128 px up.
- `public/logos/matchops-badge-small.svg` - the small cut (ring, ball, laurel
  hint, no lettering). Used for the favicons (16/32/48 px) only.

The script writes: `icons/icon-{192,512}.png` (transparent, badge at 84%),
`icons/icon-maskable-{192,512}.png` (solid `#0f172a`, badge at 72% (the Android 12+ splash trims only its thin cream rim)),
`icons/play-store-icon-512.png` (solid `#0f172a`, badge at 86%),
`icons/apple-touch-icon.png`, `icons/favicon-{16,32}.png`, `favicon.png`,
`favicon.ico`, `logos/app-logo{,-yellow}.png` (1024 px, transparent) and every
`splash/apple-splash-W-H.png`.

**Play Store / TWA icons to use** (the TWA bakes its icons into the AAB, so a
new badge needs a new AAB):

| Asset | File |
|---|---|
| Play Console high-res icon (512 x 512, 32-bit PNG) | `public/icons/play-store-icon-512.png` - full-bleed square on `#0f172a`, badge at 86%; Play applies its own rounded mask, so do NOT upload the transparent `icon-512x512.png` (its corners would show) or the maskable one (badge too small) |
| TWA launcher (adaptive) icon | `icons/icon-maskable-512x512.png` via `maskableIconUrl` (table above) |
| TWA splash icon / legacy launcher icon | `icons/icon-512x512.png` via `iconUrl` (table above) |
| Feature graphic, screenshots | not generated - make them from the current app |

## Step 6: Test the APK/AAB

```bash
# Install APK for testing (not AAB)
adb install app-release.apk

# Or use Android Studio's emulator
```

Verify:
- App opens without address bar (Digital Asset Links working)
- All features work correctly
- PWA installation prompt doesn't appear
- Service worker updates work

## Step 7: Upload to Play Console

1. Go to https://play.google.com/console
2. Create new app or update existing
3. Upload the AAB file
4. Complete store listing (texts: `docs/04-features/store-listing-fi.txt`, `store-listing-en.txt`)
5. Submit for review

## Troubleshooting

### Address Bar Showing

If the address bar appears, Digital Asset Links verification failed:

1. Check `assetlinks.json` is accessible
2. Verify SHA256 fingerprint matches your signing key
3. Check Content-Type header is `application/json`
4. Clear app data and reinstall

### "App not installed" Error

1. Check the device's Android version: the current build needs Android 7.0+ (API 24, `minSdkVersion 24`)
2. Ensure package name matches assetlinks.json
3. Verify signing key is correct

### Asset Links Not Found

1. Ensure the file is at `/.well-known/assetlinks.json`
2. Check CORS headers allow Google to fetch
3. Verify production deployment includes the file

## File Structure

```
public/
  .well-known/
    assetlinks.json      # Digital Asset Links for TWA verification
  manifest.json          # PWA manifest
  sw.js                  # Service worker
  icons/
    icon-192x192.png     # App icon (generated, see "Icon source of truth")
    icon-512x512.png     # High-res icon (generated)
    icon-maskable-512x512.png  # Adaptive icon (generated)
    play-store-icon-512.png    # Play Console listing icon (generated)
  logos/
    matchops-badge.svg   # Badge master
    matchops-badge-small.svg   # Small-size master (favicons)
```

## Security Notes

- The keystore is like your app's identity - protect it
- Use Play App Signing for additional security
- Rotate keys periodically if possible
- Never commit passwords to git

## Related Documentation

- [PWABuilder Documentation](https://docs.pwabuilder.com/)
- [Bubblewrap CLI](https://github.com/GoogleChrome/bubblewrap)
- [Digital Asset Links](https://developers.google.com/digital-asset-links)
- [Play Console Help](https://support.google.com/googleplay/android-developer)
