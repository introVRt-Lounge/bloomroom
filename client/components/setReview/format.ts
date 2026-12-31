import type { PreviewTrack } from '../../../src/audio/setPreview';

export function clock(date: Date): string {
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/** Section names as the models write them, in words. */
export function sectionName(label: string): string {
  const names: Record<string, string> = { inst: 'instrumental', 'pre-chorus': 'pre-chorus' };
  return names[label] ?? label;
}

/** Verse violet, chorus pink, and so on; anything unnamed stays grey. */
export function sectionColour(label: string): string {
  const colours: Record<string, string> = {
    intro: '#3b82f6',
    verse: '#8b5cf6',
    'pre-chorus': '#c026d3',
    chorus: '#ff2d95',
    bridge: '#00c2d1',
    break: '#00c2d1',
    inst: '#22c55e',
    solo: '#22c55e',
    outro: '#64748b',
    silence: '#1f2937',
  };
  return colours[label] ?? '#475569';
}

export const VERDICT_COLOUR: Record<string, string> = {
  smooth: '#5EEAB0',
  workable: '#facc15',
  clash: '#ff4d6d',
  unknown: '#8b95b0',
  cut: '#8b95b0',
};

export function trackTitle(track: Pick<PreviewTrack, 'name' | 'artist'>): string {
  return [track.artist, track.name || 'Untitled'].filter(Boolean).join(' - ');
}
