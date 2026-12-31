/**
 * The two-note "verdict is in" signal (#288), made with Web Audio so there is
 * no sound file. Browsers only allow audio after a gesture, so `unlockChime`
 * must be called from a press.
 */

import { amplitude, playback } from './playbackVolume';

const MUTE_KEY = 'mixBuddyMuted';
let context: AudioContext | null = null;

export function chimeMuted(): boolean {
  return localStorage.getItem(MUTE_KEY) === '1';
}

export function setChimeMuted(muted: boolean): void {
  localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
}

export function unlockChime(): void {
  try {
    context ??= new AudioContext();
    void context.resume();
  } catch {
    // No audio is not a fault: the verdict is on screen.
  }
}

export function playChime(): void {
  const { level, muted } = playback();
  const peak = 0.12 * amplitude(level);
  if (!context || context.state !== 'running' || chimeMuted() || muted || peak <= 0) return;
  const now = context.currentTime;
  // A rising major third then fifth: E5, A5.
  [659.25, 880].forEach((frequency, i) => {
    const oscillator = context!.createOscillator();
    const gain = context!.createGain();
    const at = now + i * 0.11;
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(peak, at + 0.015);
    gain.gain.exponentialRampToValueAtTime(Math.min(0.001, peak / 10), at + 0.22);
    oscillator.connect(gain).connect(context!.destination);
    oscillator.start(at);
    oscillator.stop(at + 0.23);
  });
}
