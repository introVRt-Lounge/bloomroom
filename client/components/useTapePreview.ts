/**
 * Hearing a tape by pointing at it. The tape's own recording is played from a
 * random point, and the two reels are drawn to match where that is.
 *
 * At rest a tape is fully rewound. Leaving it stops the sound and winds it back.
 */

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { HUB, TAPE_SPEED, packRadius } from './cassetteGeometry';

/** How long a pointer has to rest on a tape before anything is fetched. */
const HOVER_DELAY_MS = 600;
const WIND_MS = 450;
/** One notch of a wheel. */
export const SCRUB_SECONDS = 30;

export type PreviewState =
  | { phase: 'idle' | 'loading' | 'blocked' | 'failed' }
  | { phase: 'playing'; at: number; of: number };

/** One player for the page, so only one tape is ever heard. */
let player: HTMLAudioElement | null = null;
let stopCurrent: (() => void) | null = null;

/** Quietens whatever is playing, for when attention moves elsewhere. */
export const stopPreview = () => stopCurrent?.();

const stillness = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function useTapePreview(url: string | undefined, root: RefObject<HTMLElement | null>, full: number) {
  const [state, setState] = useState<PreviewState>({ phase: 'idle' });
  const delay = useRef<number | undefined>(undefined);
  const frame = useRef<number>(0);
  /** How far through the tape the reels are drawn, 0 to 1. */
  const shown = useRef(0);
  const angles = useRef({ left: 0, right: 0 });
  const listening = useRef<AbortController | null>(null);

  const draw = useCallback(
    (position: number, seconds: number) => {
      shown.current = position;
      for (const side of ['left', 'right'] as const) {
        const radius = packRadius(side === 'left' ? 1 - position : position, full);
        root.current?.querySelector(`[data-reel="${side}"]`)?.setAttribute('r', radius.toFixed(2));
        // The tape moves at one speed, so the emptier reel turns faster.
        angles.current[side] -= (seconds * TAPE_SPEED * (180 / Math.PI)) / radius;
        root.current
          ?.querySelector(`[data-hub="${side}"]`)
          ?.setAttribute('transform', `translate(${HUB[side]} ${HUB.y}) rotate(${(angles.current[side] % 360).toFixed(1)})`);
      }
    },
    [root, full],
  );

  /** Winds the drawing to `position()`, then keeps following it if `follow`. */
  const wind = useCallback(
    (position: () => number, follow: boolean) => {
      cancelAnimationFrame(frame.current);
      const still = stillness();
      const from = shown.current;
      // Rewinding turns the reels the other way.
      const way = position() < from ? -1 : 1;
      const began = performance.now();
      let last = began;
      const step = (now: number) => {
        const t = still ? 1 : Math.min(1, (now - began) / WIND_MS);
        const eased = t * (2 - t);
        const turning = still ? 0 : Math.max(0, now - last) / 1000;
        last = now;
        // Fast-forward and rewind spin much faster than playing.
        draw(from + (position() - from) * eased, t < 1 ? turning * 12 * way : turning);
        if (t < 1 || follow) frame.current = requestAnimationFrame(step);
      };
      if (still) step(began);
      else frame.current = requestAnimationFrame(step);
    },
    [draw],
  );

  const stop = useCallback(() => {
    window.clearTimeout(delay.current);
    if (!listening.current) {
      setState({ phase: 'idle' });
      return;
    }
    listening.current.abort();
    listening.current = null;
    stopCurrent = null;
    if (player) {
      player.pause();
      // Ends the download, not only the sound.
      player.removeAttribute('src');
      player.load();
    }
    setState({ phase: 'idle' });
    wind(() => 0, false);
  }, [wind]);

  const start = useCallback(() => {
    window.clearTimeout(delay.current);
    if (!url || listening.current) return;
    stopCurrent?.();
    player ??= new Audio();
    const audio = player;
    const abort = new AbortController();
    const { signal } = abort;
    listening.current = abort;
    stopCurrent = stop;
    setState({ phase: 'loading' });

    const fail = (phase: 'blocked' | 'failed') => {
      if (signal.aborted) return;
      stop();
      setState({ phase });
    };
    audio.addEventListener(
      'loadedmetadata',
      () => {
        // Anywhere but the very start and the last few minutes.
        if (Number.isFinite(audio.duration)) audio.currentTime = audio.duration * (0.05 + Math.random() * 0.8);
      },
      { signal },
    );
    audio.addEventListener(
      'playing',
      () => wind(() => (audio.duration ? audio.currentTime / audio.duration : 0), true),
      { signal, once: true },
    );
    audio.addEventListener(
      'timeupdate',
      () => {
        if (!audio.paused && Number.isFinite(audio.duration)) {
          setState({ phase: 'playing', at: audio.currentTime, of: audio.duration });
        }
      },
      { signal },
    );
    audio.addEventListener('ended', stop, { signal });
    audio.addEventListener('error', () => fail('failed'), { signal });
    document.addEventListener('visibilitychange', () => document.hidden && stop(), { signal });

    audio.preload = 'auto';
    audio.src = url;
    // Called here, not after loading, so a tap still counts as the permission.
    audio.play().catch((err: Error) => fail(err.name === 'NotAllowedError' ? 'blocked' : 'failed'));
  }, [url, stop, wind]);

  const hover = useCallback(() => {
    if (!url || listening.current) return;
    window.clearTimeout(delay.current);
    delay.current = window.setTimeout(() => {
      // Browsers refuse sound before the first click, so don't fetch anything.
      if (navigator.userActivation && !navigator.userActivation.hasBeenActive) {
        setState({ phase: 'blocked' });
        return;
      }
      start();
    }, HOVER_DELAY_MS);
  }, [url, start]);

  const toggle = useCallback(() => {
    if (listening.current) stop();
    else start();
  }, [start, stop]);

  /** Winds forward or back while it plays, stopping short of either end. */
  const scrub = useCallback(
    (seconds: number) => {
      const audio = player;
      if (!listening.current || !audio || !Number.isFinite(audio.duration)) return;
      audio.currentTime = Math.min(Math.max(0, audio.duration - 2), Math.max(0, audio.currentTime + seconds));
      setState({ phase: 'playing', at: audio.currentTime, of: audio.duration });
      wind(() => (audio.duration ? audio.currentTime / audio.duration : 0), true);
    },
    [wind],
  );

  // A tape that stops being playable, or leaves the page, goes quiet.
  useEffect(() => {
    if (!url) stop();
  }, [url, stop]);
  useEffect(
    () => () => {
      window.clearTimeout(delay.current);
      listening.current?.abort();
      if (listening.current && player) {
        player.pause();
        player.removeAttribute('src');
        player.load();
      }
      listening.current = null;
      cancelAnimationFrame(frame.current);
    },
    [],
  );

  return { state, hover, toggle, stop, scrub };
}
