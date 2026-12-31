/**
 * One tape drawn as a cassette (#417). The design is Bloomroom's own: a shell in
 * one of the mark's colours, a paper label written on by hand, and two reels.
 * It only draws; every action lives outside it, on ordinary buttons.
 */

import React, { useEffect, useId, useRef, useState } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@heroui/react';
import fitty, { type FittyInstance } from 'fitty';
import type { TapeContributor } from '../../src/audio/tapeContributors';
import Contributors from './Contributors';
import {
  CAPSTAN,
  CENTRE,
  CORNER,
  GUIDE,
  HUB,
  LABEL,
  LIP,
  SCREWS,
  SHELL,
  TAPE_WINDOW,
  TRAPEZOID,
  WINDOW,
} from './cassetteGeometry';
import '@fontsource/caveat/500.css';
import '@fontsource/caveat/700.css';

export type CassetteState = 'live' | 'expired' | 'revoked' | 'failed';

type Props = {
  /** Decides the shell colour, so a tape looks the same every visit. */
  id: string;
  name: string | null;
  /** Who made it, where that is known. */
  contributors?: TapeContributor[];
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
  revoked: 'Link off',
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
    // Writing sizes follow the cassette, which follows the screen.
    let fitted: FittyInstance | undefined;
    let width = 0;
    const shell = element.closest('.cassette') as HTMLElement;
    const write = () => {
      if (shell.clientWidth === width) return;
      width = shell.clientWidth;
      fitted?.unsubscribe();
      fitted = fitty(element, {
        minSize: Math.max(13, width * 0.045),
        maxSize: width * 0.085,
        multiLine: false,
      });
    };
    const observer = new ResizeObserver(write);
    observer.observe(shell);
    write();
    // The hand-written face is wider or narrower than its stand-in.
    void document.fonts.load('700 24px Caveat', text).then(() => fitted?.fit());
    return () => {
      observer.disconnect();
      element.removeEventListener('fit', check);
      fitted?.unsubscribe();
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

function Hub({ x }: { x: number }) {
  return (
    <g transform={`translate(${x} ${HUB.y})`}>
      <g className="cassette-hub" data-part="hub">
        <circle r={HUB.ring} fill="#d8e4de" />
        <circle r={HUB.hole} fill="#5d6f69" />
        {[0, 60, 120, 180, 240, 300].map((turn) => (
          <rect key={turn} x="-0.8" y={-HUB.hole} width="1.6" height="1.7" fill="#d8e4de" transform={`rotate(${turn})`} />
        ))}
      </g>
    </g>
  );
}

/** Everything that is moulded or printed, drawn in millimetres. */
function Shell({ wound }: { wound: number }) {
  const clip = useId();
  const { y, topHalf, bottomHalf } = TRAPEZOID;
  return (
    <svg className="cassette-art" viewBox={`0 0 ${SHELL.w} ${SHELL.h}`} aria-hidden="true">
      <clipPath id={clip}>
        <rect x={WINDOW.x} y={WINDOW.y} width={WINDOW.w} height={WINDOW.h} rx="1" />
      </clipPath>
      {[-LIP.out, SHELL.w - 2].map((x) => (
        <rect key={x} className="cassette-body" x={x} y={LIP.y} width={2 + LIP.out} height={LIP.h} rx="0.8" />
      ))}
      <rect className="cassette-body cassette-edge" data-part="shell" width={SHELL.w} height={SHELL.h} rx={CORNER} />
      <rect data-part="label" x={LABEL.x} y={LABEL.y} width={LABEL.w} height={LABEL.h} rx="1" fill="#f4f1e4" />
      <path fill="#5eeab0" d={`M${LABEL.x} ${LABEL.y}h${LABEL.w / 2}v1.6h-${LABEL.w / 2}z`} />
      <path fill="#6eb8ff" d={`M${CENTRE} ${LABEL.y}h${LABEL.w / 2}v1.6h-${LABEL.w / 2}z`} />
      <path stroke="#9db8ad" strokeWidth="0.25" d={`M14 16.9H93`} />
      <rect data-part="window" x={WINDOW.x} y={WINDOW.y} width={WINDOW.w} height={WINDOW.h} rx="1" fill="#10201d" />
      <rect x={TAPE_WINDOW.x} y={TAPE_WINDOW.y} width={TAPE_WINDOW.w} height={TAPE_WINDOW.h} fill="#8cb5a7" opacity="0.45" />
      <g clipPath={`url(#${clip})`} fill="#5a3d2b">
        <circle cx={HUB.left} cy={HUB.y} r={wound} />
        <circle cx={HUB.right} cy={HUB.y} r="9" />
      </g>
      <Hub x={HUB.left} />
      <Hub x={HUB.right} />
      <path
        data-part="trapezoid"
        className="cassette-raised"
        d={`M${CENTRE - topHalf} ${y}H${CENTRE + topHalf}L${CENTRE + bottomHalf} ${SHELL.h}H${CENTRE - bottomHalf}Z`}
      />
      {[-1, 1].map((side) => (
        <g key={side} fill="#071c19">
          <circle data-part="capstan" cx={CENTRE + side * CAPSTAN.dx} cy={CAPSTAN.y} r={CAPSTAN.r} />
          <rect
            x={CENTRE + side * GUIDE.dx - GUIDE.size / 2}
            y={GUIDE.y - GUIDE.size / 2}
            width={GUIDE.size}
            height={GUIDE.size}
            rx="1"
          />
        </g>
      ))}
      {SCREWS.map((screw) => (
        <g key={`${screw.x}-${screw.y}`} transform={`translate(${screw.x} ${screw.y})`}>
          <circle r="1.5" fill="#b9cfc6" />
          <path stroke="#2b3d38" strokeWidth="0.45" d="M-0.9 0h1.8M0-0.9v1.8" />
        </g>
      ))}
    </svg>
  );
}

function CassetteTape({ id, name, contributors, label, trackCount, date, life, state, visuals, crossfaded }: Props) {
  // The tape pack grows with the length of the set.
  const wound = 8 + Math.min(trackCount, 20) * 0.3;
  const stamp = STAMPS[state];

  return (
    <div className={`cassette cassette-shell-${shellFor(id)}`} data-state={state}>
      <Shell wound={wound} />
      <div className="cassette-title">
        <Mark />
        <LabelName text={name || label} blank={!name} />
      </div>
      <p className="cassette-sub">
        <span>{name ? label : 'Unnamed tape'}</span>
      </p>
      <div className="cassette-people">
        <Contributors contributors={contributors} />
      </div>
      {stamp && <span className="cassette-stamp">{stamp}</span>}
      <p className="cassette-meta">
        <span>
          {trackCount} {trackCount === 1 ? 'track' : 'tracks'}
        </span>
        <span>{date}</span>
        {visuals && <span className="cassette-chip">visuals</span>}
        {crossfaded && <span className="cassette-chip">crossfaded</span>}
      </p>
      <p className="cassette-life">{life}</p>
    </div>
  );
}

export default CassetteTape;
