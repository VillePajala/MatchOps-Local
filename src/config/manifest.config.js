// src/config/manifest.config.ts

// Using 'export const' to ensure it can be imported by the build script.
/** @type {Object.<string, {appName: string, shortName: string, iconPath: string, themeColor: string, displayMode: string}>} */
export const manifestConfig = {
  // Config for the 'development' branch
  development: {
    appName: "MatchOps (Dev)",
    shortName: "MatchOps Dev",
    iconPath: "/icons/icon-512x512.png", // New MatchOps icon
    themeColor: "#4f46e5", // A distinct purple for dev
    displayMode: "standalone", // Match installed PWA manifest for update detection
  },
  // Config for the 'master' branch (production)
  master: {
    // The name under the home-screen icon (iPhone and Android web installs).
    // The Play app (TWA) does not read it: its launcher name is baked into the
    // AAB from twa-manifest.json (Bubblewrap), so this never renames the Play app.
    appName: "MatchOps",
    shortName: "MatchOps",
    iconPath: "/icons/icon-512x512.png",
    themeColor: "#1e293b", // Slate-800 to match top bar
    displayMode: "standalone", // Match installed PWA manifest for update detection
  },
  // A fallback for any other branch (e.g., feature branches)
  default: {
    appName: "MatchOps (Preview)",
    shortName: "MatchOps Preview",
    iconPath: "/icons/icon-512x512.png",
    themeColor: "#1e293b", // Same as production for consistent appearance (preview indicator shown in Settings)
    displayMode: "standalone", // Match installed PWA manifest for update detection
  },
};