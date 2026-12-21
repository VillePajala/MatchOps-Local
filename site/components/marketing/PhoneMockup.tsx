import Image from 'next/image';
import React from 'react';

interface PhoneMockupProps {
  screenshot: string;
  alt?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '3xl';
  className?: string;
  style?: React.CSSProperties;
  zIndex?: number;
  imageFilter?: string;
  priority?: boolean;
  /**
   * The image's rendered CSS width for the browser's srcset choice. Defaults to the frame's own
   * width; pass it when the frame is sized by its container (e.g. `className="!w-full"`).
   * Too large a value makes the browser shrink a big image several times over, which looks
   * jaggy, especially in a rotated frame.
   */
  sizes?: string;
  /** Show a "screenshot coming soon" placeholder instead of the image. */
  comingSoon?: boolean;
  comingSoonLabel?: string;
  /** Status-bar clock; by default a plausible time for the scene (match, practice, home). */
  clock?: string;
}

// The Samsung (One UI) system bars the real phone always shows, as in the YouTube thumbnails
// (~/matchops-design/youtube-thumbs/render.mjs): dark, light icons, a punch-hole camera.
const BAR_BG = '#0b1222';
const BAR_FG = '#e8ecf4';
const NAV_FG = '#a3acbd';

/** A plausible clock per scene: a match at midday, a practice in the evening, home later. */
const clockFor = (screenshot: string) => {
  if (/training/i.test(screenshot)) return '17:49';
  if (/timer|planner|matchview|quickgoal|finish|tacticalboard|futsal|positionbalance|attendance/i.test(screenshot)) return '12:31';
  return '20:14';
};

function StatusBar({ time }: { time: string }) {
  return (
    <div
      aria-hidden="true"
      className="relative flex items-center justify-between"
      style={{
        fontFamily: 'Roboto, "Segoe UI", Arial, sans-serif',
        fontWeight: 500,
        fontSize: '3.5cqw',
        height: '2.1em',
        padding: '0 1.6em 0 1.9em',
        color: BAR_FG,
        background: BAR_BG,
        lineHeight: 1,
      }}
    >
      <span>{time}</span>
      <i
        className="absolute rounded-full"
        style={{ left: '50%', top: '50%', width: '0.9em', height: '0.9em', margin: '-0.45em 0 0 -0.45em', background: '#000', boxShadow: '0 0 0 0.12em #1a2236' }}
      />
      <svg viewBox="0 0 64 16" style={{ height: '1em', width: '4em' }}>
        <g fill={BAR_FG}>
          <rect x="0" y="10" width="3" height="5" rx="1" />
          <rect x="5" y="7" width="3" height="8" rx="1" />
          <rect x="10" y="4" width="3" height="11" rx="1" />
          <rect x="15" y="1" width="3" height="14" rx="1" />
          <path d="M30 14.5l-2.2-2.6a3.4 3.4 0 0 1 4.4 0zM24.6 8.2a8.2 8.2 0 0 1 10.8 0l-1.6 1.9a5.7 5.7 0 0 0-7.6 0zM21.4 4.4a13 13 0 0 1 17.2 0L37 6.3a10.4 10.4 0 0 0-14 0z" />
          <rect x="44" y="3" width="17" height="10" rx="2.5" fill="none" stroke={BAR_FG} strokeWidth="1.5" />
          <rect x="46" y="5" width="11" height="6" rx="1" />
          <rect x="62" y="6" width="1.6" height="4" rx=".8" />
        </g>
      </svg>
    </div>
  );
}

/** Android three-button navigation: recent apps, home, back (1.6x the status bar's height). */
function NavBar() {
  return (
    <div aria-hidden="true" className="flex items-center justify-around" style={{ height: '11.8cqw', padding: '0 8cqw', background: BAR_BG }}>
      <svg viewBox="0 0 24 24" style={{ height: '4.6cqw', width: '4.6cqw' }} fill="none" stroke={NAV_FG} strokeWidth="2" strokeLinecap="round">
        <path d="M6 5v14M12 5v14M18 5v14" />
      </svg>
      <svg viewBox="0 0 24 24" style={{ height: '4.6cqw', width: '4.6cqw' }} fill="none" stroke={NAV_FG} strokeWidth="2">
        <rect x="4" y="4" width="16" height="16" rx="6" />
      </svg>
      <svg viewBox="0 0 24 24" style={{ height: '4.6cqw', width: '4.6cqw' }} fill="none" stroke={NAV_FG} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M15 5l-7 7 7 7" />
      </svg>
    </div>
  );
}

export default function PhoneMockup({
  screenshot,
  alt = 'App screenshot',
  size = 'md',
  className = '',
  style = {},
  zIndex = 0,
  imageFilter = 'contrast(1.075) saturate(1.025)',
  priority = false,
  sizes: imageSizes,
  comingSoon = false,
  comingSoonLabel = 'Screenshot coming soon',
  clock,
}: PhoneMockupProps) {
  const sizes = {
    xs: { width: 60, height: 130 },
    sm: { width: 80, height: 173 },
    md: { width: 120, height: 260 },
    lg: { width: 160, height: 347 },
    xl: { width: 200, height: 433 },
    '2xl': { width: 240, height: 520 },
    '3xl': { width: 300, height: 650 },
  };

  const { width } = sizes[size];
  const time = clock ?? clockFor(screenshot);

  // The frame is a size container: every part below is sized in cqw (% of the frame's width), so
  // the bezel, the status bar and the navigation bar keep the same proportions from the 60 px
  // thumbnail to the desktop hero. Height follows from the parts: bezel + status bar + the
  // screenshot at its own 1080x2340 ratio + navigation bar, so nothing covers the app's edges.
  return (
    <div
      className={`relative ${className}`}
      style={{ width: width + 8, maxWidth: '100%', containerType: 'inline-size', zIndex, ...style }}
    >
      <div
        style={{
          background: 'linear-gradient(145deg, #3a3a3a, #1a1a1a)',
          borderRadius: '13cqw',
          padding: '3cqw',
          boxShadow: `
            0 0 0 1px rgba(255,255,255,0.1),
            0 25px 50px -12px rgba(0,0,0,0.7),
            0 0 60px -15px rgba(245, 158, 11, 0.2),
            inset 0 1px 1px rgba(255,255,255,0.1)
          `,
        }}
      >
        {/* Screen: status bar, the screenshot inset with small corners, navigation bar. */}
        <div className="overflow-hidden" style={{ background: BAR_BG, borderRadius: '10cqw' }}>
          <StatusBar time={time} />
          <div
            className="relative w-full overflow-hidden"
            style={{
              aspectRatio: '1080 / 2340',
              borderRadius: '2.5cqw',
              filter: comingSoon ? undefined : (imageFilter || undefined),
            }}
          >
            {comingSoon ? (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-gradient-to-br from-slate-800 to-slate-900 px-3 text-center">
                <svg className="h-6 w-6 text-slate-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
                  <rect x="3" y="3" width="18" height="18" rx="2" />
                  <circle cx="8.5" cy="8.5" r="1.5" />
                  <path d="M21 15l-5-5L5 21" />
                </svg>
                <span className="text-[10px] font-medium uppercase tracking-wide text-slate-400 leading-tight">{comingSoonLabel}</span>
              </div>
            ) : (
              <Image src={screenshot} alt={alt} fill sizes={imageSizes ?? `${width}px`} quality={90} className="object-cover" priority={priority} />
            )}
          </div>
          <NavBar />
        </div>
      </div>
    </div>
  );
}
