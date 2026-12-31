/**
 * One tape drawn as a cassette (#417). The design is Bloomroom's own: a shell in
 * one of the mark's colours, a paper label written on by hand, and two reels.
 * It only draws; every action lives outside it, on ordinary buttons.
 */

import React, { useEffect, useRef, useState } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@heroui/react';
import fitty from 'fitty';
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

/**
 * A label is one line: a long name is written smaller, as on a real tape, down
 * to a readable floor. Past that it is cut, and a button shows the whole of it.
 */
function LabelName({ text, blank }: { text: string; blank: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    const check = () => setCut(element.scrollWidth > element.clientWidth + 1);
    element.addEventListener('fit', check);
    const fitted = fitty(element, { minSize: 17, maxSize: 30, multiLine: false });
    // The hand-written face is wider or narrower than its stand-in.
    void document.fonts.load('700 24px Caveat', text).then(() => fitted.fit());
    return () => {
      element.removeEventListener('fit', check);
      fitted.unsubscribe();
    };
  }, [text]);

  return (
    <>
      <span className="cassette-name-box">
        <span ref={ref} className={blank ? 'cassette-name cassette-name-blank' : 'cassette-name'}>
          {text}
        </span>
      </span>
      {cut && (
        <Popover placement="bottom">
          <PopoverTrigger>
            <button type="button" className="cassette-more" aria-label="Show full name">
              more
            </button>
          </PopoverTrigger>
          <PopoverContent>
            <p className="max-w-xs break-words py-1 text-sm">{text}</p>
          </PopoverContent>
        </Popover>
      )}
    </>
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
          <LabelName text={name || label} blank={!name} />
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
