import { getImageProps } from 'next/image';
import { useEffect, useRef, useState } from 'react';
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
  /** The same video on YouTube, linked under the player. */
  youtubeUrl: string;
  className?: string;
}

// Music drift handling: small drift is pulled back by nudging the music's speed (no audible
// jumps); a large one (e.g. after a stall) is fixed by jumping the music to the video's time.
const DRIFT_OK_S = 0.1;
const DRIFT_JUMP_S = 1;
const NUDGE = 0.08;

const formatTime = (s: number) => {
  const t = Math.max(0, Math.floor(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};

/**
 * Self-hosted vertical video with its music as a separate track. Nothing plays by itself:
 * the visitor starts it, and the music follows the video (play, pause, seek, rate, end),
 * with drift correction. The music can be muted on its own.
 */
export default function MusicVideo({ src, music, poster, title, youtubeUrl, className = '' }: MusicVideoProps) {
  const { t } = useTranslation('common');
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const [started, setStarted] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);

  // The metadata can load before hydration, so its event may be missed: read it once on mount.
  useEffect(() => {
    const video = videoRef.current;
    if (video && video.readyState >= 1 && Number.isFinite(video.duration)) setDuration(video.duration);
  }, []);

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

  // Poster through the image optimiser: a phone-sized file (sharp at 2x) instead of the full
  // screenshot. getImageProps builds a URL the optimiser accepts.
  const posterUrl = getImageProps({ src: poster, alt: '', width: 300, height: 650 }).props.src;

  return (
    <div className={`w-full max-w-[300px] ${className}`}>
      <div className="relative aspect-[9/16] w-full overflow-hidden rounded-[1.5rem] border border-slate-700/60 bg-black shadow-2xl shadow-black/50">
        <video
          ref={videoRef}
          src={src}
          poster={posterUrl}
          playsInline
          preload="metadata"
          className="absolute inset-0 h-full w-full object-cover object-top"
          onClick={started ? togglePlay : undefined}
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
              <span className="flex h-16 w-16 items-center justify-center rounded-full bg-primary text-slate-900 shadow-lg transition-transform group-hover:scale-110">
                <svg viewBox="0 0 24 24" className="ml-1 h-7 w-7" fill="currentColor" aria-hidden="true">
                  <path d="M8 5v14l11-7z" />
                </svg>
              </span>
              <span className="rounded-full bg-slate-950/70 px-3 py-1 text-sm font-semibold text-white">
                {t('home.video.play')}
              </span>
            </span>
            <span className="absolute inset-x-0 bottom-0 p-4 text-left text-sm font-semibold text-white">{title}</span>
          </button>
        ) : (
          <div className="absolute inset-x-0 bottom-0 flex items-center gap-2 bg-gradient-to-t from-slate-950/90 to-transparent px-3 pb-3 pt-8 text-white">
            <button
              type="button"
              onClick={togglePlay}
              aria-label={playing ? t('home.player.pause') : t('home.player.play')}
              className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-slate-900/70 hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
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
            <input
              type="range"
              min={0}
              max={duration || 0}
              step={0.1}
              value={Math.min(time, duration || 0)}
              onChange={(e) => seek(Number(e.target.value))}
              aria-label={t('home.player.seek')}
              aria-valuetext={`${formatTime(time)} / ${formatTime(duration)}`}
              className="h-1 min-w-0 flex-1 cursor-pointer accent-primary"
            />
            <span className="flex-shrink-0 text-xs tabular-nums text-slate-200" aria-hidden="true">
              {formatTime(time)}
            </span>
            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              aria-pressed={muted}
              aria-label={muted ? t('home.player.unmute') : t('home.player.mute')}
              className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-slate-900/70 hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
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
      <p className="mt-1 text-center text-xs">
        <a href={youtubeUrl} target="_blank" rel="noopener noreferrer" className="text-slate-400 underline hover:text-primary">
          {t('home.player.youtube')}
        </a>
      </p>
    </div>
  );
}
