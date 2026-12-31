/**
 * One volume for everything the mix screens play (#315): scrub previews, join
 * auditions and the Mix Buddy beep. Remembered on the device.
 */

const LEVEL_KEY = 'playback.level.v1';
const MUTE_KEY = 'playback.muted.v1';
/** Slider position, well below full: a headset is close to the ears. */
export const DEFAULT_LEVEL = 0.5;

export type Playback = { level: number; muted: boolean };

const listeners = new Set<() => void>();
let current: Playback | null = null;

function read(): Playback {
  try {
    const stored = localStorage.getItem(LEVEL_KEY);
    const level = stored == null ? NaN : Number(stored);
    return {
      level: level >= 0 && level <= 1 ? level : DEFAULT_LEVEL,
      muted: localStorage.getItem(MUTE_KEY) === '1',
    };
  } catch {
    return { level: DEFAULT_LEVEL, muted: false };
  }
}

export function playback(): Playback {
  current ??= read();
  return current;
}

export function setPlayback(next: Partial<Playback>): void {
  current = { ...playback(), ...next };
  try {
    localStorage.setItem(LEVEL_KEY, String(current.level));
    localStorage.setItem(MUTE_KEY, current.muted ? '1' : '0');
  } catch {
    // Private browsing: the choice still holds until the page closes.
  }
  listeners.forEach((listener) => listener());
}

export function subscribePlayback(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Loudness is heard roughly as the square of the amplitude, so the slider is too. */
export function amplitude(level: number): number {
  return level * level;
}

/** Keep an audio element at the shared volume; returns the way to stop. */
export function followPlayback(audio: HTMLMediaElement): () => void {
  const apply = () => {
    const { level, muted } = playback();
    // Skip no-op writes: each one fires `volumechange`.
    if (Math.abs(audio.volume - amplitude(level)) > 0.001) audio.volume = amplitude(level);
    if (audio.muted !== muted) audio.muted = muted;
  };
  apply();
  return subscribePlayback(apply);
}
