/**
 * One tape drawn as a cassette (#417). The design is Bloomroom's own: a shell in
 * one of the mark's colours, a paper label written on by hand, and two reels.
 * It only draws; every action lives outside it, on ordinary buttons.
 */

import React from 'react';
import '@fontsource/caveat/500.css';
import '@fontsource/caveat/700.css';

export type CassetteState = 'live' | 'expired' | 'revoked' | 'failed';

type Props = {
  /** Decides the shell colour, so a tape looks the same every visit. */
  id: string;
  name: string | null;
  label: string;
  trackCount: number;
  date: string;
  life: string;
  state: CassetteState;
  visuals: boolean;
  crossfaded: boolean;
};

const STAMPS: Record<CassetteState, string | null> = {
  live: null,
  expired: 'Expired',
  revoked: 'Link killed',
  failed: 'Failed',
};

const SHELLS = 3;

function shellFor(id: string): number {
  let sum = 0;
  for (const char of id) sum += char.charCodeAt(0);
  return sum % SHELLS;
}

/** The mushroom from our own mark. */
function Mark() {
  return (
    <svg viewBox="0 18 100 76" aria-hidden="true" className="cassette-mark">
      <path fill="#1f9e74" d="M4 62C4 38 18 22 35 22S66 38 66 62Z" />
      <path fill="#2f7fd1" d="M34 62C34 38 48 22 65 22S96 38 96 62Z" />
      <path fill="none" stroke="#1f9e74" strokeWidth="6" strokeLinecap="round" d="M20 70v14M36 70v21" />
      <path fill="none" stroke="#2f7fd1" strokeWidth="6" strokeLinecap="round" d="M64 70v21M80 70v14" />
    </svg>
  );
}

function Reel({ x, wound }: { x: number; wound: number }) {
  return (
    <g transform={`translate(${x} 20)`}>
      <circle r={wound} className="cassette-wound" />
      <g className="cassette-hub">
        <circle r="9" fill="#effff8" />
        <circle r="4" fill="#071c19" />
        <path stroke="#071c19" strokeWidth="2.5" d="M0-9v5M0 4v5M-7.8-4.5l4.3 2.5M3.5 2l4.3 2.5M-7.8 4.5l4.3-2.5M3.5-2l4.3-2.5" />
      </g>
    </g>
  );
}

function CassetteTape({ id, name, label, trackCount, date, life, state, visuals, crossfaded }: Props) {
  // The tape pack grows with the length of the set.
  const wound = 11 + Math.min(trackCount, 20) * 0.4;
  const stamp = STAMPS[state];

  return (
    <div className={`cassette cassette-shell-${shellFor(id)}`} data-state={state}>
      <div className="cassette-paper">
        <div className="cassette-title">
          <Mark />
          <span className={name ? 'cassette-name' : 'cassette-name cassette-name-blank'}>{name || label}</span>
        </div>
        <p className="cassette-sub">{name ? label : 'Unnamed tape'}</p>

        <div className="cassette-window">
          <svg viewBox="0 0 160 40" aria-hidden="true">
            <rect width="160" height="40" rx="20" fill="#071c19" />
            <Reel x={24} wound={wound} />
            <Reel x={136} wound={11} />
            <path stroke="#8cb5a7" strokeWidth="1" d="M52 8h56M52 32h56" opacity="0.5" />
          </svg>
          {stamp && <span className="cassette-stamp">{stamp}</span>}
        </div>

        <p className="cassette-meta">
          <span>
            {trackCount} {trackCount === 1 ? 'track' : 'tracks'}
          </span>
          <span>{date}</span>
          {visuals && <span className="cassette-chip">visuals</span>}
          {crossfaded && <span className="cassette-chip">crossfaded</span>}
        </p>
      </div>

      <div className="cassette-foot">
        <span className="cassette-screw" aria-hidden="true" />
        <p className="cassette-life">{life}</p>
        <span className="cassette-screw" aria-hidden="true" />
      </div>
    </div>
  );
}

export default CassetteTape;
