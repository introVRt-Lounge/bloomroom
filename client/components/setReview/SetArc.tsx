import React, { useEffect, useRef, useState } from 'react';
import { Button } from '@heroui/react';
import { setStory } from '../../../src/audio/setStory';
import type { SetPreview } from '../../../src/audio/setPreview';
import KeyJourney from './KeyJourney';
import { trackTitle } from './format';

const HEIGHT = 128;
const EDGE = 18;

/** The chart is drawn at its shown width, so its labels stay legible on a phone. */
function useWidth() {
  const ref = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(600);
  useEffect(() => {
    if (!ref.current) return undefined;
    const watch = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width) || 600));
    watch.observe(ref.current);
    return () => watch.disconnect();
  });
  return [ref, width] as const;
}

/** One measure across the running order. A track without it leaves a gap. */
function Trend({ label, values, names, format, colour, steadyShown = false }: {
  label: string;
  values: Array<number | null>;
  names: string[];
  format: (v: number) => string;
  colour: string;
  /** Draw a measure that never moves too: holding steady is worth seeing. */
  steadyShown?: boolean;
}) {
  const [ref, width] = useWidth();
  const known = values.filter((v): v is number => v != null);
  const steady = known.every((v) => format(v) === format(known[0]));
  if (known.length < 2 || (steady && !steadyShown)) return null;
  const low = Math.min(...known);
  const high = Math.max(...known);
  // A small wobble must not fill the chart, and a steady line sits in the middle.
  const span = Math.max(high - low, steadyShown ? high * 0.08 : 0) || 1;
  const floor = (low + high - span) / 2;
  const x = (i: number) => EDGE + (i * (width - 2 * EDGE)) / Math.max(1, values.length - 1);
  const y = (v: number) => HEIGHT - 20 - ((v - floor) / span) * (HEIGHT - 40);
  const path = values
    .map((v, i) => (v == null ? '' : `${i === 0 || values[i - 1] == null ? 'M' : 'L'}${x(i)},${y(v)}`))
    .join(' ');
  // Every point of a short set; the ends and extremes of a long one.
  const labelled = (v: number, i: number) =>
    values.length <= 10 || i === 0 || i === values.length - 1 || v === low || v === high;

  return (
    <figure ref={ref} className="min-w-0">
      <figcaption className="text-xs text-gray-400">{label}</figcaption>
      <svg viewBox={`0 0 ${width} ${HEIGHT}`} className="block w-full" role="img" aria-label={`${label}: ${values.map((v, i) => `${names[i]} ${v == null ? 'unknown' : format(v)}`).join(', ')}`}>
        <path d={path} fill="none" stroke={colour} strokeWidth="2" />
        {values.map((v, i) =>
          v == null ? null : (
            <g key={i}>
              <title>{`${i + 1}. ${names[i]}: ${format(v)}`}</title>
              <circle cx={x(i)} cy={y(v)} r="12" fill="transparent" />
              <circle cx={x(i)} cy={y(v)} r="4" fill={colour} />
              {/* Under the lowest point, where the lines leaving it cannot cross the figure. */}
              {labelled(v, i) && (
                <text x={x(i)} y={!steady && v === low ? y(v) + 17 : y(v) - 8} textAnchor="middle" className="fill-gray-200 text-[11px]">
                  {format(v)}
                </text>
              )}
            </g>
          ),
        )}
      </svg>
    </figure>
  );
}

/** Where the set goes: tempo, loudness and keys over the running order (#305). */
function SetArc({ preview, onCopy, copied }: {
  preview: SetPreview;
  onCopy: () => void;
  copied: boolean;
}) {
  const names = preview.tracks.map(trackTitle);
  const story = setStory(preview);

  return (
    <section aria-label="Mix journey" data-testid="set-arc" className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="lounge-eyebrow">The journey</p>
        <Button size="sm" variant="flat" color="secondary" onPress={onCopy}>
          {copied ? 'Copied' : 'Copy liner notes'}
        </Button>
      </div>
      {story.length > 0 && (
        <ul className="space-y-1 text-sm text-gray-200">
          {story.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {/* Tempo, loudness and key read together: side by side where there is room. */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <div className="min-w-0 flex-1 space-y-2">
          <Trend
            label="Tempo (BPM)"
            values={preview.tracks.map((t) => t.playedBpm)}
            names={names}
            format={(v) => String(Math.round(v))}
            colour="var(--lounge-accent)"
            steadyShown
          />
          <Trend
            label="Loudness as mastered (LUFS, higher is louder)"
            values={preview.tracks.map((t) => t.loudnessLufs)}
            names={names}
            format={(v) => v.toFixed(1)}
            colour="var(--lounge-violet)"
          />
        </div>
        {preview.tracks.some((t) => t.camelot) && (
          <div className="lg:w-[22rem] lg:shrink-0">
            <KeyJourney preview={preview} names={names} />
          </div>
        )}
      </div>
    </section>
  );
}

export default SetArc;
