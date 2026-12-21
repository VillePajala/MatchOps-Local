import { getImageProps } from 'next/image';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'next-i18next';

interface MusicVideoProps {
  /** Silent vertical (9:16) MP4 served from /public/videos. */
  src: string;
  /** Background music for this video (same length), played in sync with it. */
  music: string;
  /** Local screenshot shown before play. */
  poster: string;
  /** Video title: the start button's accessible name. */
  title: string;
  /** Short text on the poster in place of the title, e.g. "Lyhyesti · 0:37". */
  label?: string;
  /** The same video on YouTube, linked under the player; null = not on YouTube yet (no link). */
  youtubeUrl: string | null;
  /**
   * Try to start playing when the player mounts. Only for a player that appears because the
   * visitor pressed a button; if the browser blocks it, the poster's play button stays.
   */
  autoStart?: boolean;
  className?: string;
}

// Music drift handling: small drift is pulled back by nudging the music's speed (no audible
// jumps); a large one (e.g. after a stall) is fixed by jumping the music to the video's time.
const DRIFT_OK_S = 0.1;
const DRIFT_JUMP_S = 1;
const NUDGE = 0.08;
// While playing, the controls fade out this long after the last interaction.
const HIDE_AFTER_MS = 2500;
// A single click waits this long, so a double-click (full screen) does not also pause.
const CLICK_DELAY_MS = 250;

const formatTime = (s: number) => {
  const t = Math.max(0, Math.floor(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};

// Vendor-prefixed Fullscreen API members (Safari on iPad/macOS; iPhone only has the video one).
type FsDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitFullscreenEnabled?: boolean;
  webkitExitFullscreen?: () => Promise<void> | void;
};
type FsElement = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };
type FsVideo = HTMLVideoElement & { webkitEnterFullscreen?: () => void };
type FsMode = 'none' | 'element' | 'video';

const fullscreenElement = () => {
  const d = document as FsDocument;
  return d.fullscreenElement ?? d.webkitFullscreenElement ?? null;
};

/**
 * Self-hosted vertical video with its music as a separate track. Nothing plays by itself:
 * the visitor starts it, and the music follows the video (play, pause, seek, rate, end),
 * with drift correction. The music can be muted on its own.
 *
 * The controls fade out while playing and come back on pointer movement, a tap, focus or a
 * key press; they stay while paused. Full screen (button or double-click) enlarges the whole
 * player, so our controls and the music sync keep working. iPhone has no element full screen:
 * there the video's own full screen is used, and the music keeps following the video's events.
 */
export default function MusicVideo({
  src,
  music,
  poster,
  title,
  label,
  youtubeUrl,
  autoStart = false,
  className = '',
}: MusicVideoProps) {
  const { t } = useTranslation('common');
  const boxRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPointer = useRef<string>('mouse');
  const [started, setStarted] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [controlsShown, setControlsShown] = useState(true);
  const [fsMode, setFsMode] = useState<FsMode>('none');
  const [isFs, setIsFs] = useState(false);

  // The metadata can load before hydration, so its event may be missed: read it once on mount.
  // Full-screen support is also only known in the browser.
  useEffect(() => {
    const video = videoRef.current as FsVideo | null;
    const box = boxRef.current as FsElement | null;
    if (video && video.readyState >= 1 && Number.isFinite(video.duration)) setDuration(video.duration);
    const d = document as FsDocument;
    if (box && (d.fullscreenEnabled || d.webkitFullscreenEnabled) && ('requestFullscreen' in box || 'webkitRequestFullscreen' in box)) {
      setFsMode('element');
    } else if (video && typeof video.webkitEnterFullscreen === 'function') {
      setFsMode('video');
    }
  }, []);

  useEffect(() => {
    const onChange = () => setIsFs(fullscreenElement() === boxRef.current);
    document.addEventListener('fullscreenchange', onChange);
    document.addEventListener('webkitfullscreenchange', onChange);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      document.removeEventListener('webkitfullscreenchange', onChange);
    };
  }, []);

  useEffect(
    () => () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
      if (clickTimer.current) clearTimeout(clickTimer.current);
    },
    [],
  );

  // Show the controls; while playing, schedule them to fade out again.
  const revealControls = useCallback(() => {
    setControlsShown(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => {
      const video = videoRef.current;
      // Keyboard focus inside the player keeps the controls (a mouse click's focus does not).
      const active = document.activeElement;
      const keyboardFocus = !!active && !!boxRef.current?.contains(active) && active.matches(':focus-visible');
      if (video && !video.paused && !video.ended && !keyboardFocus) setControlsShown(false);
    }, HIDE_AFTER_MS);
  }, []);

  // Paused or ended: the controls stay. Playing: they fade after a while.
  useEffect(() => {
    if (playing) {
      revealControls();
    } else {
      if (hideTimer.current) clearTimeout(hideTimer.current);
      setControlsShown(true);
    }
  }, [playing, revealControls]);

  useEffect(() => {
    if (autoStart) videoRef.current?.play().catch(() => undefined);
  }, [autoStart]);

  const syncAudio = (force = false) => {
    const video = videoRef.current;
    const audio = audioRef.current;
    if (!video || !audio) return;
    const drift = audio.currentTime - video.currentTime;
    if (force || Math.abs(drift) > DRIFT_JUMP_S) {
      audio.currentTime = video.currentTime;
      audio.playbackRate = video.playbackRate;
    } else if (Math.abs(drift) > DRIFT_OK_S) {
      audio.playbackRate = video.playbackRate * (drift < 0 ? 1 + NUDGE : 1 - NUDGE);
    } else {
      audio.playbackRate = video.playbackRate;
    }
  };

  const playAudio = () => {
    const video = videoRef.current;
    const audio = audioRef.current;
    if (!video || !audio || video.paused) return;
    syncAudio(true);
    // A blocked or failed music start must not stop the video.
    audio.play().catch(() => undefined);
  };

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused || video.ended) {
      video.play().catch(() => undefined);
    } else {
      video.pause();
    }
  };

  const seek = (value: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = value;
    setTime(value);
  };

  const toggleFullscreen = () => {
    const box = boxRef.current as FsElement | null;
    const video = videoRef.current as FsVideo | null;
    if (!box || !video) return;
    if (fsMode === 'element') {
      const d = document as FsDocument;
      if (fullscreenElement()) {
        const exit = d.exitFullscreen ? d.exitFullscreen.bind(d) : d.webkitExitFullscreen?.bind(d);
        Promise.resolve(exit?.()).catch(() => undefined);
      } else {
        const request = box.requestFullscreen ? box.requestFullscreen.bind(box) : box.webkitRequestFullscreen?.bind(box);
        Promise.resolve(request?.()).catch(() => undefined);
      }
    } else if (fsMode === 'video') {
      // iPhone: the system player takes over; the music keeps following the video's events.
      try {
        video.webkitEnterFullscreen?.();
      } catch {
        // Not ready yet (no metadata): the button simply does nothing this time.
      }
    }
  };

  // A tap on the video while the controls are hidden only brings them back. Otherwise a click
  // plays/pauses, after a short wait so that a double-click can go full screen instead.
  const onVideoClick = () => {
    if (!started) return;
    const wasHidden = !controlsShown;
    revealControls();
    if (wasHidden && lastPointer.current !== 'mouse') return;
    if (clickTimer.current) clearTimeout(clickTimer.current);
    clickTimer.current = setTimeout(togglePlay, fsMode === 'element' ? CLICK_DELAY_MS : 0);
  };
  const onVideoDoubleClick = () => {
    if (!started || fsMode !== 'element') return;
    if (clickTimer.current) clearTimeout(clickTimer.current);
    toggleFullscreen();
  };

  // Poster through the image optimiser: a phone-sized file (sharp at 2x) instead of the full
  // screenshot. getImageProps builds a URL the optimiser accepts.
  const posterUrl = getImageProps({ src: poster, alt: '', width: 300, height: 650 }).props.src;

  const iconBtn =
    'flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-slate-900/70 hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary';

  return (
    <div className={`w-full max-w-[300px] ${className}`}>
      <div
        ref={boxRef}
        onPointerMove={(e) => {
          lastPointer.current = e.pointerType;
          if (started && e.pointerType === 'mouse') revealControls();
        }}
        onPointerDown={(e) => {
          lastPointer.current = e.pointerType;
        }}
        onKeyDown={() => {
          if (started) revealControls();
        }}
        onFocus={() => {
          if (started) revealControls();
        }}
        className={
          isFs
            ? `relative h-full w-full bg-black ${controlsShown ? '' : 'cursor-none'}`
            : 'relative aspect-[9/16] w-full overflow-hidden rounded-card border border-slate-700/60 bg-black shadow-2xl shadow-black/50'
        }
      >
        <video
          ref={videoRef}
          src={src}
          poster={posterUrl}
          playsInline
          preload="none"
          className={`absolute inset-0 h-full w-full ${isFs ? 'object-contain' : 'object-cover object-top'}`}
          onClick={onVideoClick}
          onDoubleClick={onVideoDoubleClick}
          onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
          onDurationChange={(e) => setDuration(e.currentTarget.duration || 0)}
          onPlay={() => {
            setStarted(true);
            setPlaying(true);
            playAudio();
          }}
          onPlaying={playAudio}
          onPause={() => {
            setPlaying(false);
            audioRef.current?.pause();
          }}
          onWaiting={() => audioRef.current?.pause()}
          onSeeked={() => syncAudio(true)}
          onRateChange={(e) => {
            if (audioRef.current) audioRef.current.playbackRate = e.currentTarget.playbackRate;
          }}
          onEnded={() => {
            setPlaying(false);
            audioRef.current?.pause();
          }}
          onTimeUpdate={(e) => {
            setTime(e.currentTarget.currentTime);
            if (!e.currentTarget.paused && audioRef.current && !audioRef.current.paused) syncAudio();
          }}
        />
        <audio ref={audioRef} src={music} preload="none" muted={muted} />

        {!started ? (
          <button
            type="button"
            onClick={togglePlay}
            aria-label={`${t('home.video.play')}: ${title}`}
            className="group absolute inset-0 h-full w-full cursor-pointer"
          >
            <span className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/20 to-slate-950/10" />
            <span className="absolute inset-0 flex flex-col items-center justify-center gap-3">
              <span className="flex h-16 w-16 items-center justify-center rounded-full bg-primary text-slate-900 shadow-lg transition-transform group-hover:scale-110 motion-reduce:transition-none">
                <svg viewBox="0 0 24 24" className="ml-1 h-7 w-7" fill="currentColor" aria-hidden="true">
                  <path d="M8 5v14l11-7z" />
                </svg>
              </span>
              <span className="rounded-full bg-slate-950/70 px-3 py-1 text-sm font-semibold text-white">
                {t('home.video.play')}
              </span>
            </span>
            <span className="absolute inset-x-0 bottom-0 p-4 text-left text-sm font-semibold text-white">{label ?? title}</span>
          </button>
        ) : (
          <div
            data-controls
            className={`absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/90 to-transparent px-3 pb-3 pt-8 text-white transition-opacity duration-300 motion-reduce:transition-none ${
              controlsShown ? 'opacity-100' : 'pointer-events-none opacity-0'
            }`}
          >
            <div className={isFs ? 'mx-auto max-w-[min(100%,calc(100vh*9/16))]' : ''}>
              {/* The timeline gets its own row, so it stays usable in a narrow player. */}
              <div className="px-1 pb-2">
                <input
                  type="range"
                  min={0}
                  max={duration || 0}
                  step={0.1}
                  value={Math.min(time, duration || 0)}
                  onChange={(e) => {
                    seek(Number(e.target.value));
                    revealControls();
                  }}
                  aria-label={t('home.player.seek')}
                  aria-valuetext={`${formatTime(time)} / ${formatTime(duration)}`}
                  className="block h-1 w-full cursor-pointer accent-primary"
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    togglePlay();
                    revealControls();
                  }}
                  aria-label={playing ? t('home.player.pause') : t('home.player.play')}
                  className={iconBtn}
                >
                  {playing ? (
                    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor" aria-hidden="true">
                      <path d="M7 5h4v14H7zM13 5h4v14h-4z" />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 24 24" className="ml-0.5 h-5 w-5" fill="currentColor" aria-hidden="true">
                      <path d="M8 5v14l11-7z" />
                    </svg>
                  )}
                </button>
                <span className="mr-auto flex-shrink-0 text-xs tabular-nums text-slate-200" aria-hidden="true">
                  {formatTime(time)}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setMuted((m) => !m);
                    revealControls();
                  }}
                  aria-pressed={muted}
                  aria-label={muted ? t('home.player.unmute') : t('home.player.mute')}
                  className={iconBtn}
                >
                  {muted ? (
                    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                      <path d="M11 5 6 9H3v6h3l5 4V5z" fill="currentColor" stroke="none" />
                      <path d="m16 9 5 6M21 9l-5 6" strokeLinecap="round" />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                      <path d="M11 5 6 9H3v6h3l5 4V5z" fill="currentColor" stroke="none" />
                      <path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" strokeLinecap="round" />
                    </svg>
                  )}
                </button>
                {fsMode !== 'none' && (
                  <button
                    type="button"
                    onClick={() => {
                      toggleFullscreen();
                      revealControls();
                    }}
                    aria-label={isFs ? t('home.player.exitFullscreen') : t('home.player.fullscreen')}
                    className={iconBtn}
                  >
                    {isFs ? (
                      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />
                      </svg>
                    ) : (
                      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
                      </svg>
                    )}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      <p className="mt-3 text-center text-xs leading-relaxed text-slate-500">
        {t('home.player.music')}: &ldquo;Werq&rdquo;, Kevin MacLeod (
        <a href="https://incompetech.com" target="_blank" rel="noopener noreferrer" className="underline hover:text-slate-300">
          incompetech.com
        </a>
        ),{' '}
        <a
          href="https://creativecommons.org/licenses/by/4.0/"
          target="_blank"
          rel="noopener noreferrer"
          className="underline hover:text-slate-300"
        >
          CC BY 4.0
        </a>
      </p>
      {youtubeUrl && (
        <p className="mt-1 text-center text-xs">
          <a href={youtubeUrl} target="_blank" rel="noopener noreferrer" className="text-slate-400 underline hover:text-primary">
            {t('home.player.youtube')}
          </a>
        </p>
      )}
    </div>
  );
}
