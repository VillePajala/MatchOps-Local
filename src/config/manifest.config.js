// src/config/manifest.config.ts

// Using 'export const' to ensure it can be imported by the build script.
/** @type {Object.<string, {appName: string, shortName: string, iconPath: string, themeColor: string, displayMode: string}>} */
export const manifestConfig = {
  // Config for the 'development' branch
  development: {
    appName: "MatchOps Pallopantterit (Dev)",
    shortName: "Pallopantterit Dev",
    iconPath: "/icons/icon-512x512.png", // New MatchOps icon
    themeColor: "#4f46e5", // A distinct purple for dev
    displayMode: "standalone", // Match installed PWA manifest for update detection
  },
  // Config for the 'master' branch (production)
  master: {
    appName: "MatchOps Local",
    shortName: "MatchOps Local",
    iconPath: "/icons/icon-512x512.png",
    themeColor: "#2c1824", // Slate-800 to match top bar
    displayMode: "standalone", // Match installed PWA manifest for update detection
  },
  // Pallopantterit club preview (branch club/pallopantterit-preview - NEVER merged; preview only)
  'club/pallopantterit-preview': {
    appName: "MatchOps Pallopantterit",
    shortName: "Pallopantterit",
    iconPath: "/icons/icon-512x512.png",
    themeColor: "#140a10", // warm near-black canvas
    displayMode: "standalone",
  },
  // A fallback for any other branch (e.g., feature branches)
  default: {
    appName: "MatchOps Pallopantterit (Preview)",
    shortName: "Pallopantterit",
    iconPath: "/icons/icon-512x512.png",
    themeColor: "#140a10", // Same as production for consistent appearance (preview indicator shown in Settings)
    displayMode: "standalone", // Match installed PWA manifest for update detection
  },
};