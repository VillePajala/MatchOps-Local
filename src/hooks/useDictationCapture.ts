/**
 * Kirjuri recording controller (PR 2).
 *
 * Lives at orchestration level, NOT inside TimerOverlay: the overlay is an
 * opt-in surface, and the hands-free trigger (PR 4, earbud taps via Media
 * Session) must reach the recorder whether or not the overlay is open.
 *
 * Capture now, understand later: a press produces one clip stamped with the
 * match clock + period at press time and stores it in the device-local audio
 * DB. No transcription, no game event yet - the inbox (PR 3) turns clips into
 * `note` events. While a session is armed (mic stream held) the
 * recordingSessionSignal keeps the screen awake and suppresses the
 * long-background force-reload.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import logger from '@/utils/logger';
import { setRecordingSessionActive } from '@/utils/recordingSessionSignal';
import { DEFAULT_GAME_ID } from '@/config/constants';
import type { AudioClipMeta } from '@/utils/audioClipStore';
import {
  AudioQuotaError,
  countClips,
  deleteClip,
  rotateOldClips,
  saveClip,
} from '@/utils/audioClipStore';

export type DictationPermission = 'unknown' | 'granted' | 'denied';

export interface DictationControls {
  isSupported: boolean;
  /** False on the scratch (unsaved) game: autosave is off there, so a note would vanish. */
  available: boolean;
  permission: DictationPermission;
  isRecording: boolean;
  /** Clips stored for the current game (shown as a badge until the inbox lands). */
  clipCount: number;
  /** First press ever: explain, then ask for the mic (the app's first runtime permission). */
  needsIntro: boolean;
  /**
   * The clip this hook stored most recently, so a caller that started a
   * recording can pick its own clip up again (the spoken-report panel
   * transcribes it on the spot instead of sending it to the inbox).
   */
  lastClip: AudioClipMeta | null;
  acknowledgeIntro: () => void;
  start: () => void;
  stop: () => void;
}

interface UseDictationCaptureProps {
  currentGameId: string | null;
  userId?: string;
  timeElapsedInSeconds: number;
  currentPeriod: number;
  gameStatus: 'notStarted' | 'inProgress' | 'periodEnd' | 'gameEnd';
  showToast: (
    message: string,
    type?: 'success' | 'error' | 'info',
    options?: { action?: { label: string; onClick: () => void }; durationMs?: number },
  ) => void;
  t: (key: string, fallback: string) => string;
}

/** A tap shorter than this is an accident, not a note. */
const MIN_CLIP_MS = 400;
/** A stuck press must not record the whole half. */
const MAX_CLIP_MS = 60_000;
/**
 * Keep the mic warm this long after a clip so successive notes start
 * instantly, then release it: the OS "microphone in use" indicator must not
 * glow for the rest of the match after one two-second note (review #746),
 * and the resume safety net comes back while nothing is being recorded.
 */
const IDLE_RELEASE_MS = 60_000;
const INTRO_SEEN_KEY = 'matchops_dictation_intro_seen';

const MIME_CANDIDATES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];

export function isDictationSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getUserMedia === 'function' &&
    typeof MediaRecorder !== 'undefined'
  );
}

export function pickMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return undefined;
  return MIME_CANDIDATES.find((type) => MediaRecorder.isTypeSupported(type));
}

/** Why the microphone could not be opened, in the words the UI has strings for. */
export type MicFailure = 'unsupported' | 'denied' | 'noMicrophone' | 'startFailed';

export function classifyMicError(error: unknown): Exclude<MicFailure, 'unsupported'> {
  const name = error instanceof Error || (typeof error === 'object' && error !== null && 'name' in error)
    ? String((error as { name: unknown }).name)
    : '';
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') return 'denied';
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return 'noMicrophone';
  return 'startFailed';
}

function readIntroSeen(): boolean {
  try {
    // eslint-disable-next-line no-restricted-globals -- one-time UI flag, not app data (same pattern as the tour/wizard flags)
    return localStorage.getItem(INTRO_SEEN_KEY) === '1';
  } catch {
    return true;
  }
}

function writeIntroSeen(): void {
  try {
    // eslint-disable-next-line no-restricted-globals -- one-time UI flag, not app data
    localStorage.setItem(INTRO_SEEN_KEY, '1');
  } catch {
    // Not persistable - the in-session state still moves on.
  }
}

export function useDictationCapture({
  currentGameId,
  userId,
  timeElapsedInSeconds,
  currentPeriod,
  gameStatus,
  showToast,
  t,
}: UseDictationCaptureProps): DictationControls {
  const [isSupported] = useState(isDictationSupported);
  const [permission, setPermission] = useState<DictationPermission>('unknown');
  const [isRecording, setIsRecording] = useState(false);
  // Keyed by game so a game switch shows 0 without a synchronous reset.
  const [counts, setCounts] = useState<{ gameId: string | null; count: number }>({ gameId: null, count: 0 });
  const clipCount = counts.gameId === currentGameId ? counts.count : 0;
  const [needsIntro, setNeedsIntro] = useState(() => !readIntroSeen());
  const [lastClip, setLastClip] = useState<AudioClipMeta | null>(null);
  const available = !!currentGameId && currentGameId !== DEFAULT_GAME_ID;

  // Latest values without re-creating the press handlers every clock tick.
  const elapsedRef = useRef(timeElapsedInSeconds);
  const periodRef = useRef(currentPeriod);
  const gameIdRef = useRef(currentGameId);
  const toastRef = useRef(showToast);
  const tRef = useRef(t);
  useEffect(() => {
    elapsedRef.current = timeElapsedInSeconds;
  }, [timeElapsedInSeconds]);
  useEffect(() => {
    periodRef.current = currentPeriod;
  }, [currentPeriod]);
  useEffect(() => {
    gameIdRef.current = currentGameId;
  }, [currentGameId]);
  useEffect(() => {
    toastRef.current = showToast;
    tRef.current = t;
  }, [showToast, t]);

  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const stampRef = useRef<{ gameId: string; time: number; period: number; startedAt: number } | null>(null);
  const autoStopRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const idleReleaseRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isRecordingRef = useRef(false);

  const disarm = useCallback(() => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.stop();
      } catch {
        // Already stopping.
      }
    }
    recorderRef.current = null;
    if (autoStopRef.current) {
      clearTimeout(autoStopRef.current);
      autoStopRef.current = null;
    }
    if (idleReleaseRef.current) {
      clearTimeout(idleReleaseRef.current);
      idleReleaseRef.current = null;
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    isRecordingRef.current = false;
    // React state follows via recorder.onstop (an external callback), so this
    // is safe to call from effects and cleanup.
    setRecordingSessionActive(false);
  }, []);

  // Every armed state expires - whether it came from a press or from the
  // intro acknowledgement alone (review #746 follow-up).
  const scheduleIdleRelease = useCallback(() => {
    if (idleReleaseRef.current) clearTimeout(idleReleaseRef.current);
    idleReleaseRef.current = setTimeout(() => {
      idleReleaseRef.current = null;
      if (!isRecordingRef.current) disarm();
    }, IDLE_RELEASE_MS);
  }, [disarm]);

  const arm = useCallback(async (): Promise<MediaStream | null> => {
    if (!isSupported) {
      toastRef.current(tRef.current('dictation.unsupported', 'Voice notes are not supported on this device.'), 'error');
      return null;
    }
    if (streamRef.current) return streamRef.current;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      // The OS can revoke the mic (call comes in, another app grabs it).
      stream.getTracks().forEach((track) => {
        track.addEventListener('ended', disarm, { once: true });
      });
      setPermission('granted');
      setRecordingSessionActive(true);
      scheduleIdleRelease();
      rotateOldClips(Date.now(), userId).catch((error) => {
        logger.warn('[dictation] clip rotation failed (non-fatal)', error);
      });
      return stream;
    } catch (error) {
      const kind = classifyMicError(error);
      if (kind === 'denied') {
        setPermission('denied');
        toastRef.current(
          tRef.current(
            'dictation.permissionDenied',
            "Microphone access was denied. Allow it in your phone's app settings to dictate notes.",
          ),
          'error',
        );
      } else if (kind === 'noMicrophone') {
        toastRef.current(tRef.current('dictation.noMicrophone', 'No microphone found.'), 'error');
      } else {
        logger.warn('[dictation] getUserMedia failed', error);
        toastRef.current(tRef.current('dictation.startFailed', 'Could not start recording.'), 'error');
      }
      return null;
    }
  }, [isSupported, userId, disarm, scheduleIdleRelease]);

  const finalizeClip = useCallback(
    async (mimeType: string) => {
      const stamp = stampRef.current;
      const chunks = chunksRef.current;
      chunksRef.current = [];
      stampRef.current = null;
      if (!stamp) return;
      const durationMs = Date.now() - stamp.startedAt;
      const blob = new Blob(chunks, { type: mimeType || 'audio/webm' });
      if (durationMs < MIN_CLIP_MS || blob.size === 0) return; // accidental tap

      const id = `clip-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
      try {
        const data = await blob.arrayBuffer();
        await saveClip(
          {
            id,
            gameId: stamp.gameId,
            time: Math.round(stamp.time * 100) / 100,
            period: stamp.period,
            createdAt: new Date().toISOString(),
            durationMs,
            mimeType: blob.type,
            sizeBytes: blob.size,
            data,
          },
          userId,
        );
        const bump = (delta: number) =>
          setCounts((prev) => ({
            gameId: stamp.gameId,
            count: Math.max(0, (prev.gameId === stamp.gameId ? prev.count : 0) + delta),
          }));
        bump(1);
        setLastClip({
          id,
          gameId: stamp.gameId,
          time: Math.round(stamp.time * 100) / 100,
          period: stamp.period,
          createdAt: new Date().toISOString(),
          durationMs,
          mimeType: blob.type,
          sizeBytes: blob.size,
        });
        toastRef.current(tRef.current('dictation.captured', 'Note captured'), 'info', {
          action: {
            label: tRef.current('controlBar.undo', 'Undo'),
            onClick: () => {
              deleteClip(id, userId)
                .then(() => bump(-1))
                .catch((error) => logger.warn('[dictation] undo delete failed', error));
            },
          },
          durationMs: 5000,
        });
      } catch (error) {
        if (error instanceof AudioQuotaError) {
          toastRef.current(tRef.current('dictation.storageFull', 'Not enough storage for voice notes.'), 'error');
        } else {
          // Never pass the blob/stream objects along - keep Sentry extras small.
          logger.error('[dictation] clip save failed', error instanceof Error ? error : new Error(String(error)));
          toastRef.current(tRef.current('dictation.saveFailed', 'Could not save the note.'), 'error');
        }
      }
    },
    [userId],
  );

  const stop = useCallback(() => {
    if (!isRecordingRef.current) return;
    isRecordingRef.current = false;
    setIsRecording(false);
    if (autoStopRef.current) {
      clearTimeout(autoStopRef.current);
      autoStopRef.current = null;
    }
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop(); // onstop finalizes the clip
      } catch (error) {
        logger.warn('[dictation] recorder.stop failed', error);
      }
    }
    scheduleIdleRelease();
  }, [scheduleIdleRelease]);

  const start = useCallback(() => {
    if (isRecordingRef.current) return;
    const gameId = gameIdRef.current;
    if (!gameId || gameId === DEFAULT_GAME_ID) {
      // The scratch game is never autosaved - a clip keyed to it would be orphaned.
      toastRef.current(tRef.current('dictation.noGame', 'Open a game before dictating.'), 'info');
      return;
    }
    if (idleReleaseRef.current) {
      clearTimeout(idleReleaseRef.current);
      idleReleaseRef.current = null;
    }
    isRecordingRef.current = true; // claim before the async arm so a fast release cannot double-start
    void arm().then((stream) => {
      if (!stream || !isRecordingRef.current) {
        isRecordingRef.current = false;
        return;
      }
      try {
        const mimeType = pickMimeType();
        const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
        chunksRef.current = [];
        stampRef.current = { gameId, time: elapsedRef.current, period: periodRef.current, startedAt: Date.now() };
        recorder.ondataavailable = (event: BlobEvent) => {
          if (event.data.size > 0) chunksRef.current.push(event.data);
        };
        recorder.onstop = () => {
          setIsRecording(false);
          void finalizeClip(recorder.mimeType);
        };
        recorder.onerror = () => {
          logger.warn('[dictation] recorder error');
          toastRef.current(tRef.current('dictation.startFailed', 'Could not start recording.'), 'error');
          stop();
        };
        recorder.start();
        recorderRef.current = recorder;
        setIsRecording(true);
        autoStopRef.current = setTimeout(stop, MAX_CLIP_MS);
      } catch (error) {
        isRecordingRef.current = false;
        logger.warn('[dictation] MediaRecorder start failed', error);
        toastRef.current(tRef.current('dictation.startFailed', 'Could not start recording.'), 'error');
      }
    });
  }, [arm, finalizeClip, stop]);

  const acknowledgeIntro = useCallback(() => {
    writeIntroSeen();
    setNeedsIntro(false);
    void arm();
  }, [arm]);

  // Badge count follows the game (state is set only from the async result).
  useEffect(() => {
    if (!currentGameId || currentGameId === DEFAULT_GAME_ID) return;
    let cancelled = false;
    const gameId = currentGameId;
    countClips(gameId, userId)
      .then((count) => {
        if (!cancelled) setCounts({ gameId, count });
      })
      .catch(() => {
        if (!cancelled) setCounts({ gameId, count: 0 });
      });
    return () => {
      cancelled = true;
    };
  }, [currentGameId, userId]);

  // The session ends with the match, with a game switch, and with unmount.
  useEffect(() => {
    if (gameStatus === 'gameEnd') disarm();
  }, [gameStatus, disarm]);
  useEffect(() => {
    return () => disarm();
  }, [currentGameId, disarm]);

  return { isSupported, available, permission, isRecording, clipCount, needsIntro, lastClip, acknowledgeIntro, start, stop };
}

/** One recording held in memory only: never written to IndexedDB, never synced. */
export interface MemoryClip {
  blob: Blob;
  durationMs: number;
  /**
   * Loudest input level (0..1, the meter's scale) heard during the take, or
   * null when the browser could not measure it (no AudioContext, or the
   * context never ran). Lets the caller skip sending a silent take.
   */
  peakLevel: number | null;
}

/** A one-off take shorter than this holds no idea worth paying to transcribe. */
export const MIN_MEMORY_CLIP_MS = 1_000;
/**
 * Below this peak level (meter scale, ~ -38 dBFS RMS) the microphone heard no
 * speech: room noise only. Normal talk at phone distance peaks well above 0.2.
 */
export const SILENT_PEAK_LEVEL = 0.05;

export interface InMemoryRecorder {
  isSupported: boolean;
  isRecording: boolean;
  /** Milliseconds since the recording started (0 when idle). */
  elapsedMs: number;
  /** Input level 0..1 for a meter; stays 0 where the browser cannot measure it. */
  level: number;
  /** Opens the mic and starts recording; resolves to the reason it could not, or null. */
  start: () => Promise<MicFailure | null>;
  /** Ends the recording; the clip arrives through `onClip`. */
  stop: () => void;
  /** Ends the recording and throws the audio away (no `onClip`). */
  cancel: () => void;
}

interface UseInMemoryRecorderProps {
  /** The recording stops by itself after this long, and is then delivered like a Stop. */
  maxMs: number;
  /** A finished recording, or null when it was shorter than MIN_MEMORY_CLIP_MS or empty. */
  onClip: (clip: MemoryClip | null) => void;
}

/**
 * Push-to-talk capture for a one-off transcription (the drill sketch's idea
 * text). Same mic, MIME candidates and permission handling as the match
 * recorder above, but nothing is stored: the chunks live in this hook until
 * Stop, become one Blob handed to `onClip`, and the hook keeps no reference
 * to it. The mic is released as soon as the recording ends - there is no
 * warm idle period here, because a drill idea is one take, not a stream of
 * notes during a match.
 */
export function useInMemoryRecorder({ maxMs, onClip }: UseInMemoryRecorderProps): InMemoryRecorder {
  const [isSupported] = useState(isDictationSupported);
  const [isRecording, setIsRecording] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [level, setLevel] = useState(0);

  const onClipRef = useRef(onClip);
  useEffect(() => {
    onClipRef.current = onClip;
  }, [onClip]);

  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef(0);
  const timersRef = useRef<Array<ReturnType<typeof setTimeout> | ReturnType<typeof setInterval>>>([]);
  const audioCtxRef = useRef<AudioContext | null>(null);
  /** Bumped by every start/stop/cancel so a slow getUserMedia cannot revive a cancelled take. */
  const tokenRef = useRef(0);
  const discardRef = useRef(false);
  /** Loudest level of this take; null until the meter has read a live (non-zero) sample. */
  const peakRef = useRef<number | null>(null);

  const release = useCallback(() => {
    timersRef.current.forEach((id) => clearInterval(id as ReturnType<typeof setInterval>));
    timersRef.current = [];
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
    setIsRecording(false);
    setElapsedMs(0);
    setLevel(0);
  }, []);

  const stop = useCallback(() => {
    tokenRef.current += 1;
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop(); // onstop delivers the clip and releases the mic
        return;
      } catch (error) {
        logger.warn('[dictation] recorder.stop failed', { name: error instanceof Error ? error.name : 'unknown' });
      }
    }
    chunksRef.current = [];
    release();
  }, [release]);

  const cancel = useCallback(() => {
    discardRef.current = true;
    stop();
  }, [stop]);

  const start = useCallback(async (): Promise<MicFailure | null> => {
    if (!isSupported) return 'unsupported';
    if (recorderRef.current) return null;
    const token = ++tokenRef.current;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (error) {
      const kind = classifyMicError(error);
      if (kind === 'startFailed') logger.warn('[dictation] getUserMedia failed', { name: error instanceof Error ? error.name : 'unknown' });
      return kind;
    }
    if (token !== tokenRef.current) {
      // Cancelled (or closed) while the permission prompt was up.
      stream.getTracks().forEach((track) => track.stop());
      return null;
    }
    streamRef.current = stream;
    try {
      const mimeType = pickMimeType();
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      chunksRef.current = [];
      discardRef.current = false;
      peakRef.current = null;
      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const chunks = chunksRef.current;
        chunksRef.current = [];
        const durationMs = Date.now() - startedAtRef.current;
        const discard = discardRef.current;
        discardRef.current = false;
        release();
        if (discard) return;
        const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || 'audio/webm' });
        const peakLevel = peakRef.current;
        peakRef.current = null;
        onClipRef.current(durationMs < MIN_MEMORY_CLIP_MS || blob.size === 0 ? null : { blob, durationMs, peakLevel });
      };
      recorder.onerror = () => {
        logger.warn('[dictation] recorder error');
        discardRef.current = true;
        stop();
      };
      // The OS can take the mic away mid-take (a call comes in): keep what was said.
      stream.getTracks().forEach((track) => track.addEventListener?.('ended', () => stop(), { once: true }));
      recorder.start();
      recorderRef.current = recorder;
      startedAtRef.current = Date.now();
      setIsRecording(true);
      setElapsedMs(0);
      timersRef.current.push(setInterval(() => setElapsedMs(Date.now() - startedAtRef.current), 250));
      timersRef.current.push(setTimeout(stop, maxMs));
      startLevelMeter(stream);
      return null;
    } catch (error) {
      logger.warn('[dictation] MediaRecorder start failed', { name: error instanceof Error ? error.name : 'unknown' });
      recorderRef.current = null;
      release();
      return 'startFailed';
    }

    function startLevelMeter(source: MediaStream) {
      const Ctx =
        typeof window !== 'undefined'
          ? window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
          : undefined;
      if (!Ctx) return; // the pulse alone shows it is listening
      try {
        const ctx = new Ctx();
        // A context made after an await may start suspended; the Dictate tap is the user gesture.
        if (ctx.state === 'suspended') ctx.resume().catch(() => undefined);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        ctx.createMediaStreamSource(source).connect(analyser);
        audioCtxRef.current = ctx;
        const data = new Uint8Array(analyser.fftSize);
        timersRef.current.push(
          setInterval(() => {
            analyser.getByteTimeDomainData(data);
            let sum = 0;
            for (const v of data) sum += ((v - 128) / 128) ** 2;
            // Speech sits around 0.05-0.2 RMS; scale so normal talk fills most of the bar.
            const level = Math.min(1, Math.sqrt(sum / data.length) * 4);
            // An exact digital zero is a meter that is not running (a suspended
            // context), not a quiet room - a live mic always has some noise.
            // Leave the peak unmeasured then, so the take is still sent.
            if (sum > 0 && ctx.state === 'running') peakRef.current = Math.max(peakRef.current ?? 0, level);
            setLevel(level);
          }, 100),
        );
      } catch {
        // The meter is a nicety; the recording does not depend on it.
      }
    }
  }, [isSupported, maxMs, release, stop]);

  // Leaving drops the take: nothing outlives the screen it was recorded on.
  useEffect(() => () => {
    discardRef.current = true;
    tokenRef.current += 1;
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        // Already stopping.
      }
    }
    chunksRef.current = [];
    timersRef.current.forEach((id) => clearInterval(id as ReturnType<typeof setInterval>));
    timersRef.current = [];
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    audioCtxRef.current?.close().catch(() => undefined);
    audioCtxRef.current = null;
  }, []);

  return { isSupported, isRecording, elapsedMs, level, start, stop, cancel };
}
